-- Shared savings circles keep each member's money in their own SpendWise budget.
create table if not exists public.shared_savings_goals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check(length(trim(title)) between 1 and 120),
  description text not null default '',
  target_amount numeric(12,2) not null check(target_amount>0),
  target_date date,
  status text not null default 'active' check(status in ('active','target_reached','completed','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists shared_savings_goals_owner_status on public.shared_savings_goals(owner_id,status,created_at desc);

create table if not exists public.shared_savings_members (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null references public.shared_savings_goals(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  invited_by uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null check(role in ('owner','member')),
  status text not null default 'pending' check(status in ('pending','accepted','declined','left')),
  invited_at timestamptz not null default now(),
  joined_at timestamptz,
  unique(goal_id,user_id)
);
create index if not exists shared_savings_members_user_status on public.shared_savings_members(user_id,status,invited_at desc);

create table if not exists public.shared_savings_plans (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null references public.shared_savings_goals(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount numeric(12,2) not null check(amount>0),
  cadence text not null check(cadence in ('weekly','monthly')),
  next_due_on date not null,
  status text not null default 'active' check(status in ('active','paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(goal_id,user_id)
);

create table if not exists public.shared_savings_events (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null references public.shared_savings_goals(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  event_type text not null check(event_type in ('goal_created','invite_sent','member_joined','invite_declined','contribution','withdrawal','purchase','plan_created','plan_updated','plan_paused','plan_resumed','installment_skipped','milestone','goal_reopened','goal_completed','goal_archived')),
  amount numeric(12,2) not null default 0 check(amount>=0),
  idempotency_key text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists shared_savings_events_goal_time on public.shared_savings_events(goal_id,created_at desc);
create unique index if not exists shared_savings_events_idempotency on public.shared_savings_events(goal_id,user_id,idempotency_key) where idempotency_key is not null;

create or replace function public.is_shared_savings_member(p_goal_id uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.shared_savings_members where goal_id=p_goal_id and user_id=auth.uid() and status='accepted');
$$;
create or replace function public.can_view_shared_savings_goal(p_goal_id uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.shared_savings_members where goal_id=p_goal_id and user_id=auth.uid() and status in ('pending','accepted'));
$$;

alter table public.shared_savings_goals enable row level security;
alter table public.shared_savings_members enable row level security;
alter table public.shared_savings_plans enable row level security;
alter table public.shared_savings_events enable row level security;
drop policy if exists "Members read shared savings goals" on public.shared_savings_goals;
create policy "Members read shared savings goals" on public.shared_savings_goals for select to authenticated using(public.can_view_shared_savings_goal(id));
drop policy if exists "Members read shared savings members" on public.shared_savings_members;
create policy "Members read shared savings members" on public.shared_savings_members for select to authenticated using(user_id=auth.uid() or public.is_shared_savings_member(goal_id));
drop policy if exists "Accepted members read shared savings plans" on public.shared_savings_plans;
create policy "Accepted members read shared savings plans" on public.shared_savings_plans for select to authenticated using(public.is_shared_savings_member(goal_id));
drop policy if exists "Accepted members read shared savings activity" on public.shared_savings_events;
create policy "Accepted members read shared savings activity" on public.shared_savings_events for select to authenticated using(public.is_shared_savings_member(goal_id));
grant select on public.shared_savings_goals,public.shared_savings_members,public.shared_savings_plans,public.shared_savings_events to authenticated;
revoke insert,update,delete on public.shared_savings_goals,public.shared_savings_members,public.shared_savings_plans,public.shared_savings_events from authenticated,anon;

create or replace function public.shared_savings_member_balance(p_goal_id uuid,p_user_id uuid)
returns numeric language sql stable security definer set search_path=public as $$
  select greatest(0,coalesce(sum(case when event_type='contribution' then amount when event_type in ('withdrawal','purchase') then -amount else 0 end),0))
  from public.shared_savings_events where goal_id=p_goal_id and user_id=p_user_id;
$$;

create or replace function public.record_shared_savings_milestones(p_goal_id uuid,p_actor_id uuid,p_group_balance numeric,p_target numeric)
returns void language plpgsql security definer set search_path=public as $$
declare v_percent integer;
begin
  foreach v_percent in array array[25,50,75,100] loop
    if (case when v_percent=100 then p_group_balance>=p_target else p_group_balance*100>=p_target*v_percent end) and not exists(
      select 1 from public.shared_savings_events where goal_id=p_goal_id and event_type='milestone' and details->>'percent'=v_percent::text
    ) then
      insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,details)
      values(p_goal_id,p_actor_id,p_actor_id,'milestone',jsonb_build_object('percent',v_percent,'target_amount',p_target));
    end if;
  end loop;
end $$;

create or replace function public.pause_shared_savings_plans_at_target(p_goal_id uuid,p_actor_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare v_plan record;
begin
  for v_plan in update public.shared_savings_plans set status='paused',updated_at=now()
    where goal_id=p_goal_id and status='active' returning user_id,amount,cadence,next_due_on
  loop
    insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,amount,details)
    values(p_goal_id,v_plan.user_id,p_actor_id,'plan_paused',v_plan.amount,jsonb_build_object('reason','target_reached','cadence',v_plan.cadence,'next_due_on',v_plan.next_due_on));
  end loop;
end $$;

create or replace function public.create_shared_savings_goal(p_title text,p_description text,p_target_amount numeric,p_target_date date,p_friend_ids uuid[])
returns uuid language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_goal uuid;v_name text;v_friend uuid;v_count integer;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if length(trim(coalesce(p_title,''))) not between 1 and 120 or p_target_amount is null or p_target_amount<=0 then raise exception 'Enter a goal name and positive target';end if;
  if p_target_date is not null and p_target_date<((now() at time zone 'Asia/Kolkata')::date) then raise exception 'Target date must be today or later';end if;
  if coalesce(cardinality(p_friend_ids),0)>15 then raise exception 'Invite up to 15 friends';end if;
  select count(distinct friend_id) into v_count from unnest(coalesce(p_friend_ids,'{}'::uuid[])) as invited(friend_id);
  if v_count<>coalesce(cardinality(p_friend_ids),0) then raise exception 'Choose each friend only once';end if;
  if exists(select 1 from unnest(coalesce(p_friend_ids,'{}'::uuid[])) as invited(friend_id) where friend_id=v_user or not exists(
    select 1 from public.friend_requests f where f.status='accepted' and least(f.requester_id,f.recipient_id)=least(v_user,invited.friend_id) and greatest(f.requester_id,f.recipient_id)=greatest(v_user,invited.friend_id))) then raise exception 'Shared goals can only include accepted SpendWise friends';end if;
  insert into public.shared_savings_goals(owner_id,title,description,target_amount,target_date)
  values(v_user,trim(p_title),coalesce(trim(p_description),''),p_target_amount,p_target_date) returning id into v_goal;
  select coalesce(nullif(trim(full_name),''),split_part(email,'@',1),'SpendWise member') into v_name from public.profiles where id=v_user;
  insert into public.shared_savings_members(goal_id,user_id,invited_by,display_name,role,status,joined_at)
  values(v_goal,v_user,v_user,coalesce(v_name,'SpendWise member'),'owner','accepted',now());
  insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,details)
  values(v_goal,v_user,v_user,'goal_created',jsonb_build_object('title',trim(p_title),'target_amount',p_target_amount));
  foreach v_friend in array coalesce(p_friend_ids,'{}'::uuid[]) loop
    select coalesce(nullif(trim(full_name),''),split_part(email,'@',1),'SpendWise friend') into v_name from public.profiles where id=v_friend;
    insert into public.shared_savings_members(goal_id,user_id,invited_by,display_name,role,status)
    values(v_goal,v_friend,v_user,coalesce(v_name,'SpendWise friend'),'member','pending');
    insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,details)
    values(v_goal,v_user,v_user,'invite_sent',jsonb_build_object('friend_name',coalesce(v_name,'SpendWise friend')));
  end loop;
  return v_goal;
end $$;

create or replace function public.respond_shared_savings_invite(p_goal_id uuid,p_accept boolean)
returns text language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_status text;v_name text;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  update public.shared_savings_members set status=case when coalesce(p_accept,false) then 'accepted' else 'declined' end,joined_at=case when coalesce(p_accept,false) then now() else null end
  where goal_id=p_goal_id and user_id=v_user and status='pending' returning status,display_name into v_status,v_name;
  if v_status is null then raise exception 'This shared goal invitation is unavailable';end if;
  insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,details)
  values(p_goal_id,v_user,v_user,case when v_status='accepted' then 'member_joined' else 'invite_declined' end,jsonb_build_object('member_name',v_name));
  return v_status;
end $$;

create or replace function public.list_shared_savings_invitations()
returns table(goal_id uuid,goal_title text,owner_name text,target_amount numeric,invited_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();
begin
  if v_user is null then raise exception 'Authentication required';end if;
  return query select g.id,g.title,owner.display_name,g.target_amount,m.invited_at
  from public.shared_savings_members m join public.shared_savings_goals g on g.id=m.goal_id
  join public.shared_savings_members owner on owner.goal_id=g.id and owner.role='owner'
  where m.user_id=v_user and m.status='pending' order by m.invited_at desc;
end $$;

create or replace function public.contribute_to_shared_savings_goal(p_goal_id uuid,p_amount numeric,p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_goal public.shared_savings_goals%rowtype;v_today date:=(now() at time zone 'Asia/Kolkata')::date;v_month date;v_budget jsonb;v_available numeric;v_balance numeric;v_group numeric;v_existing public.shared_savings_events%rowtype;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if p_amount is null or p_amount<=0 or length(coalesce(p_idempotency_key,'')) not between 8 and 180 then raise exception 'Enter a valid contribution amount';end if;
  if not public.is_shared_savings_member(p_goal_id) then raise exception 'You must accept the invitation before contributing';end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text||':'||p_goal_id::text,0));
  select * into v_goal from public.shared_savings_goals where id=p_goal_id for update;
  if not found or v_goal.status<>'active' then raise exception 'This shared goal is not accepting contributions';end if;
  select * into v_existing from public.shared_savings_events where goal_id=p_goal_id and user_id=v_user and idempotency_key=p_idempotency_key;
  if found then return jsonb_build_object('status','already_recorded','event_id',v_existing.id,'member_balance',public.shared_savings_member_balance(p_goal_id,v_user));end if;
  v_month:=date_trunc('month',v_today)::date;v_budget:=public.refresh_my_budget_month(v_month);
  select pool_remaining into v_available from public.budget_months where user_id=v_user and month_start=v_month for update;
  if p_amount>coalesce(v_available,0) then return jsonb_build_object('status','insufficient_funds','available',coalesce(v_available,0));end if;
  insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason) values(v_user,v_month,v_today,-p_amount,'goal_contribution');
  insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,amount,idempotency_key)
  values(p_goal_id,v_user,v_user,'contribution',p_amount,p_idempotency_key) returning * into v_existing;
  v_budget:=public.refresh_my_budget_month(v_month);
  v_balance:=public.shared_savings_member_balance(p_goal_id,v_user);
  select coalesce(sum(public.shared_savings_member_balance(p_goal_id,m.user_id)),0) into v_group from public.shared_savings_members m where m.goal_id=p_goal_id and m.status='accepted';
  perform public.record_shared_savings_milestones(p_goal_id,v_user,v_group,v_goal.target_amount);
  if v_group>=v_goal.target_amount then
    update public.shared_savings_goals set status='target_reached',updated_at=now() where id=p_goal_id;
    perform public.pause_shared_savings_plans_at_target(p_goal_id,v_user);
  end if;
  return jsonb_build_object('status','recorded','event_id',v_existing.id,'member_balance',v_balance,'group_balance',v_group,'target_amount',v_goal.target_amount,'pool_remaining',coalesce((v_budget->>'pool_remaining')::numeric,0));
end $$;

create or replace function public.withdraw_from_shared_savings_goal(p_goal_id uuid,p_amount numeric,p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_goal public.shared_savings_goals%rowtype;v_today date:=(now() at time zone 'Asia/Kolkata')::date;v_month date;v_available numeric;v_balance numeric;v_budget jsonb;v_existing public.shared_savings_events%rowtype;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if p_amount is null or p_amount<=0 or length(coalesce(p_idempotency_key,'')) not between 8 and 180 then raise exception 'Enter a valid withdrawal amount';end if;
  if not public.is_shared_savings_member(p_goal_id) then raise exception 'You are not an active member of this goal';end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text||':'||p_goal_id::text,0));
  select * into v_goal from public.shared_savings_goals where id=p_goal_id for update;
  if not found or v_goal.status='archived' then raise exception 'This shared goal is unavailable';end if;
  if v_goal.status='completed' then raise exception 'This circle is complete. Return unused savings through the completion flow.';end if;
  select * into v_existing from public.shared_savings_events where goal_id=p_goal_id and user_id=v_user and idempotency_key=p_idempotency_key;
  if found then return jsonb_build_object('status','already_recorded','event_id',v_existing.id);end if;
  v_balance:=public.shared_savings_member_balance(p_goal_id,v_user);
  if p_amount>v_balance then raise exception 'Withdrawal exceeds your own saved contribution balance';end if;
  if p_amount>=v_balance and v_goal.status='target_reached' then
    if exists(select 1 from public.shared_savings_events where goal_id=p_goal_id and event_type='purchase') then raise exception 'The group has started recording its purchase. Return unused funds in smaller amounts after purchase';end if;
  end if;
  v_month:=date_trunc('month',v_today)::date;
  v_budget:=public.refresh_my_budget_month(v_month);
  select pool_remaining into v_available from public.budget_months where user_id=v_user and month_start=v_month for update;
  insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason) values(v_user,v_month,v_today,p_amount,'goal_contribution');
  insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,amount,idempotency_key)
  values(p_goal_id,v_user,v_user,'withdrawal',p_amount,p_idempotency_key) returning * into v_existing;
  if v_goal.status='target_reached' and p_amount=v_balance then
    if not exists(select 1 from public.shared_savings_events where goal_id=p_goal_id and event_type='purchase')
       and not exists(select 1 from public.shared_savings_members where goal_id=p_goal_id and status='accepted' and user_id<>v_user and public.shared_savings_member_balance(p_goal_id,user_id)>0) then
      update public.shared_savings_goals set status='active',updated_at=now() where id=p_goal_id;
      insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,details) values(p_goal_id,v_user,v_user,'goal_reopened',jsonb_build_object('reason','all_member_savings_returned'));
    end if;
  end if;
  if v_goal.status='target_reached' and not exists(select 1 from public.shared_savings_events where goal_id=p_goal_id and event_type='purchase')
     and not exists(select 1 from public.shared_savings_members where goal_id=p_goal_id and status='accepted' and public.shared_savings_member_balance(p_goal_id,user_id)>0) then
    update public.shared_savings_goals set status='active',updated_at=now() where id=p_goal_id;
    insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,details) values(p_goal_id,v_user,v_user,'goal_reopened',jsonb_build_object('reason','group_savings_returned'));
  end if;
  v_budget:=public.refresh_my_budget_month(v_month);
  return jsonb_build_object('status','recorded','event_id',v_existing.id,'member_balance',v_balance-p_amount,'pool_remaining',coalesce((v_budget->>'pool_remaining')::numeric,0));
end $$;

create or replace function public.set_shared_savings_plan(p_goal_id uuid,p_amount numeric,p_cadence text,p_next_due_on date default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_plan uuid;v_today date:=(now() at time zone 'Asia/Kolkata')::date;v_due date;v_existing boolean;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if not public.is_shared_savings_member(p_goal_id) then raise exception 'Accept the shared goal invitation first';end if;
  if not exists(select 1 from public.shared_savings_goals where id=p_goal_id and status='active') then raise exception 'This shared goal is not accepting plans';end if;
  if p_amount is null or p_amount<=0 or p_cadence not in ('weekly','monthly') then raise exception 'Enter an amount and choose weekly or monthly';end if;
  v_due:=coalesce(p_next_due_on,case when p_cadence='weekly' then v_today+7 else (v_today+interval '1 month')::date end);
  if v_due<v_today then raise exception 'The next contribution date cannot be in the past';end if;
  select exists(select 1 from public.shared_savings_plans where goal_id=p_goal_id and user_id=v_user) into v_existing;
  insert into public.shared_savings_plans(goal_id,user_id,amount,cadence,next_due_on,status)
  values(p_goal_id,v_user,p_amount,p_cadence,v_due,'active')
  on conflict(goal_id,user_id) do update set amount=excluded.amount,cadence=excluded.cadence,next_due_on=excluded.next_due_on,status='active',updated_at=now()
  returning id into v_plan;
  insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,amount,details)
  values(p_goal_id,v_user,v_user,case when v_existing then 'plan_updated' else 'plan_created' end,p_amount,jsonb_build_object('cadence',p_cadence,'next_due_on',v_due));
  return v_plan;
end $$;

create or replace function public.pause_shared_savings_plan(p_plan_id uuid,p_paused boolean)
returns void language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_goal uuid;v_amount numeric;v_changed integer;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  update public.shared_savings_plans set status=case when coalesce(p_paused,false) then 'paused' else 'active' end,updated_at=now()
  where id=p_plan_id and user_id=v_user returning goal_id,amount into v_goal,v_amount;
  if v_goal is null then raise exception 'Contribution plan not found';end if;
  insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,amount) values(v_goal,v_user,v_user,case when coalesce(p_paused,false) then 'plan_paused' else 'plan_resumed' end,v_amount);
end $$;

create or replace function public.skip_shared_savings_installment(p_plan_id uuid)
returns date language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_plan public.shared_savings_plans%rowtype;v_today date:=(now() at time zone 'Asia/Kolkata')::date;v_next date;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  select * into v_plan from public.shared_savings_plans where id=p_plan_id and user_id=v_user and status='active' for update;
  if not found or v_plan.next_due_on>v_today then raise exception 'There is no due installment to skip';end if;
  v_next:=case when v_plan.cadence='weekly' then v_today+7 else (v_today+interval '1 month')::date end;
  update public.shared_savings_plans set next_due_on=v_next,updated_at=now() where id=p_plan_id;
  insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,amount,details) values(v_plan.goal_id,v_user,v_user,'installment_skipped',v_plan.amount,jsonb_build_object('next_due_on',v_next));
  return v_next;
end $$;

create or replace function public.confirm_shared_savings_installment(p_plan_id uuid,p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_plan public.shared_savings_plans%rowtype;v_goal public.shared_savings_goals%rowtype;v_today date:=(now() at time zone 'Asia/Kolkata')::date;v_month date;v_available numeric;v_next date;v_event public.shared_savings_events%rowtype;v_group numeric;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if length(coalesce(p_idempotency_key,'')) not between 8 and 180 then raise exception 'Invalid contribution confirmation key';end if;
  select * into v_plan from public.shared_savings_plans where id=p_plan_id and user_id=v_user for update;
  if not found then raise exception 'Active contribution plan not found';end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text||':'||v_plan.goal_id::text,0));
  select * into v_plan from public.shared_savings_plans where id=p_plan_id and user_id=v_user for update;
  if not found then raise exception 'Active contribution plan not found';end if;
  select * into v_event from public.shared_savings_events where goal_id=v_plan.goal_id and user_id=v_user and idempotency_key=p_idempotency_key;
  if found then return jsonb_build_object('status','already_recorded','event_id',v_event.id);end if;
  if v_plan.status<>'active' then raise exception 'Resume this contribution plan before confirming';end if;
  if v_plan.next_due_on>v_today then raise exception 'This contribution is not due yet';end if;
  select * into v_goal from public.shared_savings_goals where id=v_plan.goal_id for update;
  if not found or v_goal.status<>'active' then raise exception 'This shared goal is not accepting contributions';end if;
  v_month:=date_trunc('month',v_today)::date;perform public.refresh_my_budget_month(v_month);
  select pool_remaining into v_available from public.budget_months where user_id=v_user and month_start=v_month for update;
  if v_plan.amount>coalesce(v_available,0) then return jsonb_build_object('status','insufficient_funds','available',coalesce(v_available,0),'planned_amount',v_plan.amount);end if;
  insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason) values(v_user,v_month,v_today,-v_plan.amount,'goal_contribution');
  insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,amount,idempotency_key,details)
  values(v_plan.goal_id,v_user,v_user,'contribution',v_plan.amount,p_idempotency_key,jsonb_build_object('plan_id',p_plan_id,'cadence',v_plan.cadence)) returning * into v_event;
  v_next:=case when v_plan.cadence='weekly' then v_today+7 else (v_today+interval '1 month')::date end;
  update public.shared_savings_plans set next_due_on=v_next,updated_at=now() where id=p_plan_id;
  perform public.refresh_my_budget_month(v_month);
  select coalesce(sum(public.shared_savings_member_balance(v_plan.goal_id,m.user_id)),0) into v_group from public.shared_savings_members m where m.goal_id=v_plan.goal_id and m.status='accepted';
  perform public.record_shared_savings_milestones(v_plan.goal_id,v_user,v_group,v_goal.target_amount);
  if v_group>=v_goal.target_amount then
    update public.shared_savings_goals set status='target_reached',updated_at=now() where id=v_plan.goal_id;
    perform public.pause_shared_savings_plans_at_target(v_plan.goal_id,v_user);
  end if;
  return jsonb_build_object('status','recorded','event_id',v_event.id,'next_due_on',v_next,'group_balance',v_group,'target_amount',v_goal.target_amount,'pool_remaining',coalesce((public.refresh_my_budget_month(v_month)->>'pool_remaining')::numeric,0));
end $$;

create or replace function public.record_shared_savings_purchase(p_goal_id uuid,p_title text,p_amount numeric,p_purchase_date date,p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_goal public.shared_savings_goals%rowtype;v_today date:=(now() at time zone 'Asia/Kolkata')::date;v_purchase_day date:=coalesce(p_purchase_date,(now() at time zone 'Asia/Kolkata')::date);v_month date;v_balance numeric;v_event public.shared_savings_events%rowtype;v_expense jsonb;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if p_amount is null or p_amount<=0 or length(coalesce(p_idempotency_key,'')) not between 8 and 180 then raise exception 'Enter a valid purchase amount';end if;
  if v_purchase_day>v_today then raise exception 'Purchase date cannot be in the future';end if;
  if not public.is_shared_savings_member(p_goal_id) then raise exception 'You are not an accepted member of this goal';end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text||':'||p_goal_id::text,0));
  select * into v_goal from public.shared_savings_goals where id=p_goal_id for update;
  if not found or v_goal.status not in ('target_reached','completed') then raise exception 'Reach the group target before recording its purchase';end if;
  if v_goal.status='completed' then raise exception 'This circle is completed. Return any unused reserve as a withdrawal.';end if;
  select * into v_event from public.shared_savings_events where goal_id=p_goal_id and user_id=v_user and idempotency_key=p_idempotency_key;
  if found then return jsonb_build_object('status','already_recorded','event_id',v_event.id);end if;
  if v_purchase_day<date_trunc('month',v_today)::date then raise exception 'Record shared-goal purchases in the current month so your budget stays accurate';end if;
  v_balance:=public.shared_savings_member_balance(p_goal_id,v_user);
  if p_amount>v_balance then raise exception 'Purchase share exceeds your own saved contribution balance';end if;
  v_month:=date_trunc('month',v_purchase_day)::date;
  -- Set-aside contributions already reduced flexible budget. Post the actual expense
  -- while offsetting it on the same day to keep budget usage neutral.
  insert into public.expenses(user_id,expense,category,amount,expense_date,is_recurring)
  values(v_user,left('Shared goal · '||v_goal.title||' · '||coalesce(nullif(trim(p_title),''),'Purchase'),240),'Others',p_amount,v_purchase_day::timestamptz,false)
  returning jsonb_build_object('expense_id',id) into v_expense;
  insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason) values(v_user,v_month,v_purchase_day,p_amount,'goal_contribution');
  -- The contribution already reduced this member's available pool. Offset this expense
  -- against the reserve on the same date so budget use is not counted a second time.
  insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,amount,idempotency_key,details)
  values(p_goal_id,v_user,v_user,'purchase',p_amount,p_idempotency_key,jsonb_build_object('title',coalesce(nullif(trim(p_title),''),'Purchase'),'expense_id',v_expense->>'expense_id','purchase_date',v_purchase_day)) returning * into v_event;
  perform public.refresh_my_budget_month(v_month);
  return jsonb_build_object('status','recorded','event_id',v_event.id,'expense_id',v_expense->>'expense_id','member_balance',v_balance-p_amount);
end $$;

create or replace function public.complete_shared_savings_goal(p_goal_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_goal public.shared_savings_goals%rowtype;v_group_balance numeric;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  select * into v_goal from public.shared_savings_goals where id=p_goal_id and owner_id=v_user for update;
  if not found or v_goal.status not in ('target_reached','completed') then raise exception 'Only the owner can complete a goal after it reaches its target';end if;
  if v_goal.status='completed' then return;end if;
  select coalesce(sum(public.shared_savings_member_balance(p_goal_id,m.user_id)),0) into v_group_balance from public.shared_savings_members m where m.goal_id=p_goal_id and m.status='accepted';
  if v_group_balance>0 then raise exception 'Record the purchase or withdraw each member’s remaining savings before completing this goal';end if;
  update public.shared_savings_goals set status='completed',updated_at=now() where id=p_goal_id;
  insert into public.shared_savings_events(goal_id,user_id,actor_id,event_type,details) values(p_goal_id,v_user,v_user,'goal_completed','{}'::jsonb);
end $$;

revoke all on function public.is_shared_savings_member(uuid) from public,anon;
revoke all on function public.can_view_shared_savings_goal(uuid) from public,anon;
revoke all on function public.shared_savings_member_balance(uuid,uuid) from public,anon,authenticated;
revoke all on function public.record_shared_savings_milestones(uuid,uuid,numeric,numeric) from public,anon,authenticated;
revoke all on function public.pause_shared_savings_plans_at_target(uuid,uuid) from public,anon,authenticated;
revoke all on function public.create_shared_savings_goal(text,text,numeric,date,uuid[]) from public,anon;
revoke all on function public.respond_shared_savings_invite(uuid,boolean) from public,anon;
revoke all on function public.list_shared_savings_invitations() from public,anon;
revoke all on function public.contribute_to_shared_savings_goal(uuid,numeric,text) from public,anon;
revoke all on function public.withdraw_from_shared_savings_goal(uuid,numeric,text) from public,anon;
revoke all on function public.set_shared_savings_plan(uuid,numeric,text,date) from public,anon;
revoke all on function public.pause_shared_savings_plan(uuid,boolean) from public,anon;
revoke all on function public.skip_shared_savings_installment(uuid) from public,anon;
revoke all on function public.confirm_shared_savings_installment(uuid,text) from public,anon;
revoke all on function public.record_shared_savings_purchase(uuid,text,numeric,date,text) from public,anon;
revoke all on function public.complete_shared_savings_goal(uuid) from public,anon;
grant execute on function public.is_shared_savings_member(uuid),public.can_view_shared_savings_goal(uuid),public.create_shared_savings_goal(text,text,numeric,date,uuid[]),public.respond_shared_savings_invite(uuid,boolean),public.list_shared_savings_invitations(),public.contribute_to_shared_savings_goal(uuid,numeric,text),public.withdraw_from_shared_savings_goal(uuid,numeric,text),public.set_shared_savings_plan(uuid,numeric,text,date),public.pause_shared_savings_plan(uuid,boolean),public.skip_shared_savings_installment(uuid),public.confirm_shared_savings_installment(uuid,text),public.record_shared_savings_purchase(uuid,text,numeric,date,text),public.complete_shared_savings_goal(uuid) to authenticated;
