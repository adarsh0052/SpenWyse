-- Account-linked shared expenses. Email lookup is exact-match only; no address book is imported.
create table if not exists public.shared_expense_invites (
  id uuid primary key default gen_random_uuid(),
  split_participant_id uuid not null unique references public.split_participants(id) on delete cascade,
  payer_user_id uuid not null references auth.users(id) on delete cascade,
  invited_user_id uuid not null references auth.users(id) on delete cascade,
  payer_name text not null,
  expense_title text not null,
  category text not null default 'Others',
  total_amount numeric(12,2) not null check(total_amount>0),
  share_amount numeric(12,2) not null check(share_amount>0),
  occurred_on date not null,
  status text not null default 'pending' check(status in ('pending','accepted','declined','payment_reported','settled')),
  recipient_split_id uuid references public.split_expenses(id) on delete set null,
  recipient_participant_id uuid references public.split_participants(id) on delete set null,
  recipient_transaction_id uuid references public.expenses(id) on delete set null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check(payer_user_id<>invited_user_id)
);
create index if not exists shared_expense_invites_recipient_status on public.shared_expense_invites(invited_user_id,status,created_at desc);
create index if not exists shared_expense_invites_payer_status on public.shared_expense_invites(payer_user_id,status,created_at desc);
alter table public.split_participants add column if not exists shared_invitation_id uuid references public.shared_expense_invites(id) on delete set null;
create unique index if not exists split_participants_shared_invite_unique on public.split_participants(shared_invitation_id) where shared_invitation_id is not null;

alter table public.shared_expense_invites enable row level security;
drop policy if exists "Participants read shared expense invites" on public.shared_expense_invites;
create policy "Participants read shared expense invites" on public.shared_expense_invites
  for select to authenticated using(auth.uid()=payer_user_id or auth.uid()=invited_user_id);
grant select on public.shared_expense_invites to authenticated;
revoke insert,update,delete on public.shared_expense_invites from authenticated,anon;

create or replace function public.create_split_expense(p_title text,p_total numeric,p_category text,p_paid_by text,p_occurred_on date,p_group_name text,p_owner_share numeric,p_participants jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_user uuid:=auth.uid();v_group uuid;v_split uuid;v_tx jsonb;v_row jsonb;v_sum numeric(12,2):=0;
  v_linked_user uuid;v_participant uuid;v_payer_name text;v_invites integer:=0;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if coalesce(p_paid_by,'Me')<>'Me' then raise exception 'For account-linked splits, the current user must have paid the bill';end if;
  if p_total is null or p_total<=0 or p_owner_share is null or p_owner_share<0 or p_owner_share>p_total then raise exception 'Invalid split amounts';end if;
  if coalesce(jsonb_typeof(p_participants),'')<>'array' then raise exception 'Choose at least one registered SpendWise member';end if;
  if jsonb_array_length(p_participants)<1 or jsonb_array_length(p_participants)>50 then raise exception 'Choose at least one registered SpendWise member';end if;
  if exists(select 1 from jsonb_array_elements(p_participants) x where coalesce(x->>'direction','owed_to_me')<>'owed_to_me' or coalesce((x->>'amount')::numeric,0)<=0 or nullif(x->>'user_id','') is null) then raise exception 'Every shared-expense participant must be a registered member with a positive share';end if;
  if (select count(distinct (x->>'user_id')::uuid) from jsonb_array_elements(p_participants) x)<>jsonb_array_length(p_participants) then raise exception 'A member can only be added once';end if;
  if exists(select 1 from jsonb_array_elements(p_participants) x where (x->>'user_id')::uuid=v_user or not exists(select 1 from public.profiles p where p.id=(x->>'user_id')::uuid)) then raise exception 'One of the selected members is unavailable';end if;
  if nullif(trim(p_group_name),'') is not null then insert into public.expense_groups(user_id,name) values(v_user,trim(p_group_name)) returning id into v_group;end if;
  select coalesce(nullif(trim(full_name),''),'A SpendWise user') into v_payer_name from public.profiles where id=v_user;
  insert into public.split_expenses(user_id,group_id,title,total_amount,paid_by,category,occurred_on)
  values(v_user,v_group,coalesce(nullif(trim(p_title),''),'Shared expense'),p_total,v_payer_name,coalesce(nullif(trim(p_category),''),'Others'),coalesce(p_occurred_on,current_date)) returning id into v_split;
  for v_row in select * from jsonb_array_elements(p_participants) loop
    v_linked_user:=(v_row->>'user_id')::uuid;
    v_sum:=v_sum+(v_row->>'amount')::numeric;
    insert into public.split_participants(user_id,split_expense_id,participant_name,amount_owed,direction,linked_user_id)
    values(v_user,v_split,left(coalesce(nullif(trim(v_row->>'name'),''),'SpendWise member'),100),(v_row->>'amount')::numeric,'owed_to_me',v_linked_user)
    returning id into v_participant;
    insert into public.shared_expense_invites(split_participant_id,payer_user_id,invited_user_id,payer_name,expense_title,category,total_amount,share_amount,occurred_on)
    values(v_participant,v_user,v_linked_user,v_payer_name,coalesce(nullif(trim(p_title),''),'Shared expense'),coalesce(nullif(trim(p_category),''),'Others'),p_total,(v_row->>'amount')::numeric,coalesce(p_occurred_on,current_date));
    v_invites:=v_invites+1;
  end loop;
  if abs(v_sum+p_owner_share-p_total)>0.02 then raise exception 'Your share and the invited members’ shares must add up to the bill total';end if;
  v_tx:=public.log_budget_expense(coalesce(nullif(trim(p_title),''),'Shared expense'),coalesce(nullif(trim(p_category),''),'Others'),p_total,coalesce(p_occurred_on,current_date),false);
  update public.split_expenses set transaction_id=(v_tx->>'expense_id')::uuid where id=v_split;
  return jsonb_build_object('split_expense_id',v_split,'transaction_id',v_tx->>'expense_id','invites_sent',v_invites);
end $$;
revoke all on function public.create_split_expense(text,numeric,text,text,date,text,numeric,jsonb) from public,anon;
grant execute on function public.create_split_expense(text,numeric,text,text,date,text,numeric,jsonb) to authenticated;

create or replace function public.respond_shared_expense_invite(p_invite_id uuid,p_accept boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_invite public.shared_expense_invites%rowtype;v_tx jsonb;v_expense_id uuid;v_split uuid;v_participant uuid;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  select * into v_invite from public.shared_expense_invites where id=p_invite_id and invited_user_id=v_user for update;
  if not found then raise exception 'This shared-expense notification is unavailable';end if;
  if v_invite.status<>'pending' then return jsonb_build_object('status',v_invite.status,'transaction_id',v_invite.recipient_transaction_id);end if;
  if not coalesce(p_accept,false) then
    update public.shared_expense_invites set status='declined',responded_at=now() where id=p_invite_id;
    return jsonb_build_object('status','declined');
  end if;
  v_tx:=public.log_budget_expense(v_invite.expense_title,v_invite.category,v_invite.share_amount,v_invite.occurred_on,false);
  v_expense_id:=(v_tx->>'expense_id')::uuid;
  insert into public.split_expenses(user_id,title,total_amount,paid_by,category,occurred_on,transaction_id)
  values(v_user,v_invite.expense_title,v_invite.share_amount,v_invite.payer_name,v_invite.category,v_invite.occurred_on,v_expense_id)
  returning id into v_split;
  insert into public.split_participants(user_id,split_expense_id,participant_name,amount_owed,direction,linked_user_id,shared_invitation_id)
  values(v_user,v_split,'Me',v_invite.share_amount,'i_owe',v_invite.payer_user_id,p_invite_id)
  returning id into v_participant;
  update public.shared_expense_invites set status='accepted',recipient_split_id=v_split,recipient_participant_id=v_participant,recipient_transaction_id=v_expense_id,responded_at=now() where id=p_invite_id;
  return jsonb_build_object('status','accepted','transaction_id',v_expense_id,'split_expense_id',v_split);
end $$;
revoke all on function public.respond_shared_expense_invite(uuid,boolean) from public,anon;
grant execute on function public.respond_shared_expense_invite(uuid,boolean) to authenticated;

create or replace function public.record_split_payment(p_participant_id uuid,p_amount numeric,p_idempotency_key text default gen_random_uuid()::text)
returns numeric language plpgsql security definer set search_path=public as $$
declare
  v_paid numeric;v_row public.split_participants%rowtype;v_expense public.split_expenses%rowtype;
  v_invite public.shared_expense_invites%rowtype;v_user uuid:=auth.uid();v_month date;v_today date;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if p_amount is null or p_amount<=0 then raise exception 'Payment must be positive';end if;
  select * into v_row from public.split_participants where id=p_participant_id and user_id=v_user for update;
  if not found then raise exception 'Split record is unavailable';end if;
  if v_row.shared_invitation_id is not null then
    select * into v_invite from public.shared_expense_invites where id=v_row.shared_invitation_id for update;
    if not found or v_user<>v_invite.invited_user_id then raise exception 'Shared expense is unavailable';end if;
  elsif v_row.direction='owed_to_me' then
    select * into v_invite from public.shared_expense_invites where split_participant_id=p_participant_id and payer_user_id=v_user for update;
    if not found then v_invite:=null;end if;
  end if;
  if v_row.direction='i_owe' and v_row.shared_invitation_id is null then
    perform public.refresh_my_budget_month(date_trunc('month',(now() at time zone 'Asia/Kolkata')::date)::date);
    if p_amount>(select pool_remaining from public.budget_months where user_id=v_user and month_start=date_trunc('month',(now() at time zone 'Asia/Kolkata')::date)::date) then raise exception 'Settlement exceeds your available flexible pool';end if;
  end if;
  insert into public.split_settlements(user_id,split_participant_id,amount,idempotency_key) values(v_user,p_participant_id,p_amount,p_idempotency_key) on conflict(user_id,idempotency_key) do nothing;
  if not found then return v_row.amount_paid;end if;
  if v_row.amount_paid+p_amount>v_row.amount_owed then raise exception 'Payment exceeds the remaining balance';end if;
  update public.split_participants set amount_paid=amount_paid+p_amount,settled_at=case when amount_paid+p_amount>=amount_owed then now() else null end where id=p_participant_id returning amount_paid into v_paid;
  if v_row.direction='i_owe' then
    if v_row.shared_invitation_id is not null then
      update public.shared_expense_invites set status=case when v_paid>=v_row.amount_owed then 'payment_reported' else 'accepted' end where id=v_invite.id;
    else
      select * into v_expense from public.split_expenses where id=v_row.split_expense_id and user_id=v_user;
      perform public.log_budget_expense(v_expense.title,v_expense.category,p_amount,(now() at time zone 'Asia/Kolkata')::date,false);
    end if;
  else
    v_today:=(now() at time zone 'Asia/Kolkata')::date;v_month:=date_trunc('month',v_today)::date;
    insert into public.income_transactions(user_id,description,amount,received_on,source,idempotency_key)
    values(v_user,'Split repayment · '||v_row.participant_name,p_amount,v_today,'split',p_idempotency_key);
    insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason) values(v_user,v_month,v_today,p_amount,'income_received');
    if v_invite.id is not null and v_paid>=v_row.amount_owed then update public.shared_expense_invites set status='settled',responded_at=now() where id=v_invite.id;end if;
    perform public.refresh_my_budget_month(v_month);
  end if;
  return v_paid;
end $$;
revoke all on function public.record_split_payment(uuid,numeric,text) from public,anon;
grant execute on function public.record_split_payment(uuid,numeric,text) to authenticated;
