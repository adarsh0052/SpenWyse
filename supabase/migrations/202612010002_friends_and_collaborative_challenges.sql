-- Explicit friend relationships are required for account-linked splits and shared challenges.
create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check(status in ('pending','accepted','declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check(requester_id<>recipient_id)
);
create unique index if not exists friend_requests_one_pending_pair on public.friend_requests(least(requester_id,recipient_id),greatest(requester_id,recipient_id)) where status='pending';
create unique index if not exists friend_requests_one_accepted_pair on public.friend_requests(least(requester_id,recipient_id),greatest(requester_id,recipient_id)) where status='accepted';
alter table public.friend_requests enable row level security;
drop policy if exists "Users read own friend requests" on public.friend_requests;
create policy "Users read own friend requests" on public.friend_requests for select to authenticated using(auth.uid()=requester_id or auth.uid()=recipient_id);
grant select on public.friend_requests to authenticated;
revoke insert,update,delete on public.friend_requests from authenticated,anon;

create or replace function public.send_friend_request_by_email(p_email text)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_friend uuid;v_id uuid;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  select id into v_friend from public.profiles where lower(email)=lower(trim(coalesce(p_email,''))) and id<>v_user limit 1;
  if v_friend is null then raise exception 'No SpendWise account matches that email';end if;
  if exists(select 1 from public.friend_requests where status='accepted' and least(requester_id,recipient_id)=least(v_user,v_friend) and greatest(requester_id,recipient_id)=greatest(v_user,v_friend)) then raise exception 'You are already friends';end if;
  if exists(select 1 from public.friend_requests where status='pending' and requester_id=v_friend and recipient_id=v_user) then raise exception 'This person already sent you a request';end if;
  insert into public.friend_requests(requester_id,recipient_id,status) values(v_user,v_friend,'pending')
  on conflict do nothing returning id into v_id;
  if v_id is null then raise exception 'A friend request is already pending';end if;
  return v_id;
end $$;

create or replace function public.respond_friend_request(p_request_id uuid,p_accept boolean)
returns text language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_status text;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  update public.friend_requests set status=case when coalesce(p_accept,false) then 'accepted' else 'declined' end,responded_at=now()
  where id=p_request_id and recipient_id=v_user and status='pending' returning status into v_status;
  if v_status is null then raise exception 'This friend request is unavailable';end if;
  return v_status;
end $$;

create or replace function public.list_spendwise_friends()
returns table(user_id uuid,display_name text,email text)
language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();
begin
  if v_user is null then raise exception 'Authentication required';end if;
  return query select p.id,coalesce(nullif(trim(p.full_name),''),split_part(p.email,'@',1)),p.email
  from public.friend_requests f join public.profiles p on p.id=case when f.requester_id=v_user then f.recipient_id else f.requester_id end
  where f.status='accepted' and (f.requester_id=v_user or f.recipient_id=v_user) order by 2;
end $$;

create or replace function public.list_friend_requests()
returns table(id uuid,other_user_id uuid,display_name text,email text,direction text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();
begin
  if v_user is null then raise exception 'Authentication required';end if;
  return query select f.id,p.id,coalesce(nullif(trim(p.full_name),''),split_part(p.email,'@',1)),p.email,
    case when f.recipient_id=v_user then 'incoming' else 'outgoing' end,f.created_at
  from public.friend_requests f join public.profiles p on p.id=case when f.requester_id=v_user then f.recipient_id else f.requester_id end
  where f.status='pending' and (f.requester_id=v_user or f.recipient_id=v_user) order by f.created_at desc;
end $$;

create table if not exists public.challenge_members (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.money_challenges(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null check(role in ('owner','member')),
  joined_at timestamptz not null default now(),
  unique(challenge_id,user_id)
);
insert into public.challenge_members(challenge_id,user_id,display_name,role)
select c.id,c.user_id,coalesce(nullif(trim(p.full_name),''),split_part(coalesce(p.email,u.email),'@',1),'You'),'owner'
from public.money_challenges c join auth.users u on u.id=c.user_id left join public.profiles p on p.id=c.user_id
on conflict(challenge_id,user_id) do nothing;
create or replace function public.is_challenge_member(p_challenge_id uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.challenge_members where challenge_id=p_challenge_id and user_id=auth.uid());
$$;
alter table public.challenge_members enable row level security;
drop policy if exists "Challenge members read with team" on public.challenge_members;
create policy "Challenge members read with team" on public.challenge_members for select to authenticated using(public.is_challenge_member(challenge_id));
grant select on public.challenge_members to authenticated;
revoke insert,update,delete on public.challenge_members from authenticated,anon;

drop policy if exists "Owner manages money_challenges" on public.money_challenges;
drop policy if exists "Challenge participants read challenge" on public.money_challenges;
create policy "Challenge participants read challenge" on public.money_challenges for select to authenticated using(user_id=auth.uid() or public.is_challenge_member(id));
create policy "Owners update their challenges" on public.money_challenges for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
revoke insert,delete on public.money_challenges from authenticated;

create or replace function public.create_collaborative_challenge(p_title text,p_type text,p_category text,p_target numeric,p_starts date,p_ends date,p_friend_ids uuid[])
returns uuid language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_id uuid;v_friend uuid;v_name text;v_title text:=left(trim(coalesce(p_title,'')),120);
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if v_title='' or p_type not in ('under_budget','category_cap','save_amount','no_category') or p_ends<p_starts or p_ends-p_starts>89 then raise exception 'Enter a name, valid challenge type, and duration of 1–90 days';end if;
  if p_type<>'under_budget' and coalesce(p_target,0)<=0 then raise exception 'Enter a positive target';end if;
  if coalesce(cardinality(p_friend_ids),0)>20 then raise exception 'Choose up to 20 friends';end if;
  if exists(select 1 from unnest(coalesce(p_friend_ids,'{}'::uuid[])) x where x=v_user or not exists(
    select 1 from public.friend_requests f where f.status='accepted' and least(f.requester_id,f.recipient_id)=least(v_user,x) and greatest(f.requester_id,f.recipient_id)=greatest(v_user,x))) then raise exception 'Challenges can only include people on your SpendWise friends list';end if;
  insert into public.money_challenges(user_id,title,challenge_type,category,target_amount,starts_on,ends_on)
  values(v_user,v_title,p_type,case when p_type='category_cap' then nullif(trim(p_category),'') else null end,coalesce(p_target,0),p_starts,p_ends) returning id into v_id;
  select coalesce(nullif(trim(full_name),''),split_part(email,'@',1)) into v_name from public.profiles where id=v_user;
  insert into public.challenge_members(challenge_id,user_id,display_name,role) values(v_id,v_user,coalesce(v_name,'You'),'owner');
  foreach v_friend in array coalesce(p_friend_ids,'{}'::uuid[]) loop
    select coalesce(nullif(trim(full_name),''),split_part(email,'@',1)) into v_name from public.profiles where id=v_friend;
    insert into public.challenge_members(challenge_id,user_id,display_name,role) values(v_id,v_friend,coalesce(v_name,'SpendWise friend'),'member');
  end loop;
  return v_id;
end $$;

create or replace function public.challenge_team_progress(p_challenge_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare v_challenge public.money_challenges%rowtype;v_count integer;v_value numeric:=0;v_goal numeric:=0;v_today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
  if auth.uid() is null or not public.is_challenge_member(p_challenge_id) then raise exception 'Challenge is unavailable';end if;
  select * into v_challenge from public.money_challenges where id=p_challenge_id;
  select count(*) into v_count from public.challenge_members where challenge_id=p_challenge_id;
  if v_challenge.challenge_type='category_cap' then
    select coalesce(sum(e.amount),0) into v_value from public.expenses e join public.challenge_members m on m.user_id=e.user_id and m.challenge_id=p_challenge_id
    where e.category=v_challenge.category and e.expense_day between v_challenge.starts_on and v_challenge.ends_on;
    v_goal:=v_challenge.target_amount;
  elsif v_challenge.challenge_type='save_amount' then
    select coalesce(sum(c.saved_amount),0) into v_value from public.daily_checkins c join public.challenge_members m on m.user_id=c.user_id and m.challenge_id=p_challenge_id
    where c.checkin_date between v_challenge.starts_on and v_challenge.ends_on;
    v_goal:=v_challenge.target_amount;
  else
    select count(*) into v_value from public.daily_budget_days d join public.challenge_members m on m.user_id=d.user_id and m.challenge_id=p_challenge_id
    where d.day_date between v_challenge.starts_on and least(v_challenge.ends_on,v_today) and d.status='on_track';
    v_goal:=greatest(1,(least(v_challenge.ends_on,v_today)-v_challenge.starts_on+1)*v_count);
  end if;
  return jsonb_build_object('value',v_value,'goal',v_goal,'members',v_count,'unit',case when v_challenge.challenge_type='under_budget' then 'member-days on plan' when v_challenge.challenge_type='save_amount' then 'saved' else 'spent' end);
end $$;

revoke all on function public.send_friend_request_by_email(text) from public,anon;
revoke all on function public.respond_friend_request(uuid,boolean) from public,anon;
revoke all on function public.list_spendwise_friends() from public,anon;
revoke all on function public.list_friend_requests() from public,anon;
revoke all on function public.is_challenge_member(uuid) from public,anon;
revoke all on function public.challenge_team_progress(uuid) from public,anon;
revoke all on function public.create_collaborative_challenge(text,text,text,numeric,date,date,uuid[]) from public,anon;
grant execute on function public.send_friend_request_by_email(text),public.respond_friend_request(uuid,boolean),public.list_spendwise_friends(),public.list_friend_requests(),public.is_challenge_member(uuid),public.challenge_team_progress(uuid),public.create_collaborative_challenge(text,text,text,numeric,date,date,uuid[]) to authenticated;

-- Account-linked bill invitations require an accepted friendship, checked inside the trusted RPC.
create or replace function public.create_split_expense(p_title text,p_total numeric,p_category text,p_paid_by text,p_occurred_on date,p_group_name text,p_owner_share numeric,p_participants jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_group uuid;v_split uuid;v_tx jsonb;v_row jsonb;v_sum numeric(12,2):=0;v_friend uuid;v_participant uuid;v_payer_name text;v_invites integer:=0;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if coalesce(p_paid_by,'Me')<>'Me' then raise exception 'For account-linked splits, the current user must have paid the bill';end if;
  if p_total is null or p_total<=0 or p_owner_share is null or p_owner_share<0 or p_owner_share>p_total then raise exception 'Invalid split amounts';end if;
  if coalesce(jsonb_typeof(p_participants),'')<>'array' or jsonb_array_length(p_participants)<1 or jsonb_array_length(p_participants)>20 then raise exception 'Choose at least one friend';end if;
  if exists(select 1 from jsonb_array_elements(p_participants) x where coalesce(x->>'direction','owed_to_me')<>'owed_to_me' or coalesce((x->>'amount')::numeric,0)<=0 or nullif(x->>'user_id','') is null) then raise exception 'Every split member must be a friend with a positive share';end if;
  if (select count(distinct (x->>'user_id')::uuid) from jsonb_array_elements(p_participants) x)<>jsonb_array_length(p_participants) then raise exception 'A friend can only be added once';end if;
  if exists(select 1 from jsonb_array_elements(p_participants) x where (x->>'user_id')::uuid=v_user or not exists(select 1 from public.friend_requests f where f.status='accepted' and least(f.requester_id,f.recipient_id)=least(v_user,(x->>'user_id')::uuid) and greatest(f.requester_id,f.recipient_id)=greatest(v_user,(x->>'user_id')::uuid))) then raise exception 'Splits can only be sent to people on your SpendWise friends list';end if;
  if nullif(trim(p_group_name),'') is not null then insert into public.expense_groups(user_id,name) values(v_user,trim(p_group_name)) returning id into v_group;end if;
  select coalesce(nullif(trim(full_name),''),'A SpendWise user') into v_payer_name from public.profiles where id=v_user;
  insert into public.split_expenses(user_id,group_id,title,total_amount,paid_by,category,occurred_on) values(v_user,v_group,coalesce(nullif(trim(p_title),''),'Shared expense'),p_total,v_payer_name,coalesce(nullif(trim(p_category),''),'Others'),coalesce(p_occurred_on,current_date)) returning id into v_split;
  for v_row in select * from jsonb_array_elements(p_participants) loop
    v_friend:=(v_row->>'user_id')::uuid;v_sum:=v_sum+(v_row->>'amount')::numeric;
    insert into public.split_participants(user_id,split_expense_id,participant_name,amount_owed,direction,linked_user_id) values(v_user,v_split,left(coalesce(nullif(trim(v_row->>'name'),''),'SpendWise friend'),100),(v_row->>'amount')::numeric,'owed_to_me',v_friend) returning id into v_participant;
    insert into public.shared_expense_invites(split_participant_id,payer_user_id,invited_user_id,payer_name,expense_title,category,total_amount,share_amount,occurred_on) values(v_participant,v_user,v_friend,v_payer_name,coalesce(nullif(trim(p_title),''),'Shared expense'),coalesce(nullif(trim(p_category),''),'Others'),p_total,(v_row->>'amount')::numeric,coalesce(p_occurred_on,current_date));v_invites:=v_invites+1;
  end loop;
  if abs(v_sum+p_owner_share-p_total)>0.02 then raise exception 'Your share and your friends’ shares must add up to the bill total';end if;
  v_tx:=public.log_budget_expense(coalesce(nullif(trim(p_title),''),'Shared expense'),coalesce(nullif(trim(p_category),''),'Others'),p_total,coalesce(p_occurred_on,current_date),false);
  update public.split_expenses set transaction_id=(v_tx->>'expense_id')::uuid where id=v_split;
  return jsonb_build_object('split_expense_id',v_split,'transaction_id',v_tx->>'expense_id','invites_sent',v_invites);
end $$;
revoke all on function public.create_split_expense(text,numeric,text,text,date,text,numeric,jsonb) from public,anon;
grant execute on function public.create_split_expense(text,numeric,text,text,date,text,numeric,jsonb) to authenticated;
