-- Persist savings goals independently from each month's flexible budget.
alter table public.budget_adjustments drop constraint if exists budget_adjustments_reason_check;
alter table public.budget_adjustments add constraint budget_adjustments_reason_check
  check(reason in ('income_change','locker_change','income_received','commitment_change','goal_contribution'));

alter table public.split_participants add column if not exists linked_user_id uuid references auth.users(id) on delete set null;

create table if not exists public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check(length(trim(title)) between 1 and 120),
  category text not null default 'General',
  target_amount numeric(12,2) not null check(target_amount>0),
  target_date date,
  balance numeric(12,2) not null default 0 check(balance>=0),
  status text not null default 'active' check(status in ('active','completed','archived')),
  legacy_allocation_id uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists savings_goals_owner_status on public.savings_goals(user_id,status,created_at desc);

create table if not exists public.savings_goal_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  goal_id uuid not null references public.savings_goals(id) on delete cascade,
  amount numeric(12,2) not null check(amount>0),
  direction text not null check(direction in ('contribution','withdrawal')),
  source text not null default 'manual' check(source in ('manual','legacy_migration')),
  created_at timestamptz not null default now()
);

create table if not exists public.payment_notification_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  notification_key text not null,
  candidate_id uuid references public.transaction_candidates(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key(user_id,notification_key)
);
alter table public.payment_notification_events enable row level security;
revoke all on public.payment_notification_events from anon,authenticated;
create index if not exists savings_goal_events_owner_time on public.savings_goal_events(user_id,created_at desc);

alter table public.savings_goals enable row level security;
drop policy if exists "Owners read savings goals" on public.savings_goals;
create policy "Owners read savings goals" on public.savings_goals for select to authenticated using(auth.uid()=user_id);
alter table public.savings_goal_events enable row level security;
drop policy if exists "Owners read savings goal events" on public.savings_goal_events;
create policy "Owners read savings goal events" on public.savings_goal_events for select to authenticated using(auth.uid()=user_id);
grant select on public.savings_goals,public.savings_goal_events to authenticated;
revoke insert,update,delete on public.savings_goals,public.savings_goal_events from authenticated,anon;

create or replace function public.stage_payment_notification(p_key text,p_title text,p_description text,p_merchant text,p_amount numeric,p_direction text,p_occurred_on date,p_category text)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_candidate uuid;v_batch uuid;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if length(coalesce(p_key,''))<1 or length(p_key)>180 or p_amount is null or p_amount<=0 or p_direction not in ('income','expense') then raise exception 'Invalid notification candidate';end if;
  select candidate_id into v_candidate from public.payment_notification_events where user_id=v_user and notification_key=p_key;
  if found then return v_candidate;end if;
  insert into public.payment_notification_events(user_id,notification_key,candidate_id) values(v_user,p_key,null) on conflict do nothing;
  if not found then
    select candidate_id into v_candidate from public.payment_notification_events where user_id=v_user and notification_key=p_key;
    return v_candidate;
  end if;
  insert into public.transaction_import_batches(user_id,file_name,source,row_count,status) values(v_user,'Payment notification','notification',1,'review') returning id into v_batch;
  insert into public.transaction_candidates(user_id,batch_id,source,merchant,description,category,amount,direction,occurred_on,confidence,original_reference,idempotency_key,status)
  values(v_user,v_batch,'notification',left(coalesce(nullif(trim(p_merchant),''),'UPI payment'),120),left(coalesce(p_description,''),250),coalesce(nullif(trim(p_category),''),'Others'),p_amount,p_direction,coalesce(p_occurred_on,current_date),0.68,left(coalesce(p_title,''),240),'notification-'||p_key,'pending') returning id into v_candidate;
  update public.payment_notification_events set candidate_id=v_candidate where user_id=v_user and notification_key=p_key;
  return v_candidate;
end $$;
revoke all on function public.stage_payment_notification(text,text,text,text,numeric,text,date,text) from public,anon;
grant execute on function public.stage_payment_notification(text,text,text,text,numeric,text,date,text) to authenticated;

-- Preserve old set-aside balances and their contribution history as persistent goals.
insert into public.savings_goals(user_id,title,category,target_amount,target_date,balance,legacy_allocation_id,created_at)
select a.user_id,a.title,coalesce(nullif(a.goal_category,''),'General'),greatest(coalesce(a.target_amount,0),coalesce(a.amount,0),0.01),a.target_date,a.amount,a.id,a.created_at
from public.allocations a
join auth.users u on u.id=a.user_id
on conflict(legacy_allocation_id) do nothing;

insert into public.savings_goal_events(user_id,goal_id,amount,direction,source,created_at)
select c.user_id,g.id,c.amount,c.direction,'legacy_migration',c.created_at
from public.goal_contributions c
join public.savings_goals g on g.legacy_allocation_id=c.allocation_id
where not exists(select 1 from public.savings_goal_events e where e.goal_id=g.id and e.amount=c.amount and e.direction=c.direction and e.created_at=c.created_at);

-- Remove monthly lockers after copying them. Offset the existing allocation
-- release trigger for this month so migration does not change Safe-to-Spend.
with legacy as (
  select a.user_id,sum(a.amount) as total
  from public.allocations a join auth.users u on u.id=a.user_id
  group by a.user_id having sum(a.amount)<>0
)
insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason)
select l.user_id,b.month_start,(now() at time zone 'Asia/Kolkata')::date,-l.total,'goal_contribution'
from legacy l join public.budget_months b on b.user_id=l.user_id
where b.month_start=date_trunc('month',(now() at time zone 'Asia/Kolkata')::date)::date;
delete from public.allocations;

create or replace function public.find_spendwise_user_by_email(p_email text)
returns table(user_id uuid,display_name text)
language plpgsql security definer set search_path=public as $$
declare v_caller uuid:=auth.uid();v_email text:=lower(trim(coalesce(p_email,'')));
begin
  if v_caller is null then raise exception 'Authentication required';end if;
  if length(v_email)>254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Enter a valid email address';end if;
  return query select p.id,coalesce(nullif(trim(p.full_name),''),split_part(p.email,'@',1))
  from public.profiles p where lower(p.email)=v_email and p.id<>v_caller limit 1;
end $$;

create or replace function public.create_split_expense(p_title text,p_total numeric,p_category text,p_paid_by text,p_occurred_on date,p_group_name text,p_owner_share numeric,p_participants jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_group uuid;v_split uuid;v_tx jsonb;v_row jsonb;v_sum numeric(12,2):=0;v_direction text;v_linked_user uuid;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if p_total is null or p_total<=0 or p_owner_share<0 or p_owner_share>p_total then raise exception 'Invalid split amounts';end if;
  if jsonb_typeof(p_participants)<>'array' or jsonb_array_length(p_participants)>50 then raise exception 'Invalid split participants';end if;
  if nullif(trim(p_group_name),'') is not null then insert into public.expense_groups(user_id,name) values(v_user,trim(p_group_name)) returning id into v_group;end if;
  insert into public.split_expenses(user_id,group_id,title,total_amount,paid_by,category,occurred_on)
  values(v_user,v_group,coalesce(nullif(trim(p_title),''),'Shared expense'),p_total,coalesce(nullif(trim(p_paid_by),''),'Me'),coalesce(nullif(trim(p_category),''),'Others'),coalesce(p_occurred_on,current_date)) returning id into v_split;
  for v_row in select * from jsonb_array_elements(p_participants) loop
    v_direction:=v_row->>'direction';
    if v_direction not in ('owed_to_me','i_owe') then raise exception 'Invalid split direction';end if;
    if coalesce((v_row->>'amount')::numeric,0)<0 then raise exception 'Invalid share';end if;
    v_linked_user:=nullif(v_row->>'user_id','')::uuid;
    if v_linked_user=v_user or (v_linked_user is not null and not exists(select 1 from public.profiles p where p.id=v_linked_user)) then raise exception 'Invalid linked friend';end if;
    v_sum:=v_sum+(v_row->>'amount')::numeric;
    insert into public.split_participants(user_id,split_expense_id,participant_name,amount_owed,direction,linked_user_id)
    values(v_user,v_split,left(coalesce(nullif(trim(v_row->>'name'),''),'Friend'),100),(v_row->>'amount')::numeric,v_direction,v_linked_user);
  end loop;
  if coalesce(p_paid_by,'Me')='Me' then
    if abs(v_sum+p_owner_share-p_total)>0.02 or exists(select 1 from public.split_participants where split_expense_id=v_split and direction<>'owed_to_me') then raise exception 'Friend shares and your share must add up to the expense total';end if;
    v_tx:=public.log_budget_expense(coalesce(nullif(trim(p_title),''),'Shared expense'),coalesce(nullif(trim(p_category),''),'Others'),p_total,coalesce(p_occurred_on,current_date),false);
    update public.split_expenses set transaction_id=(v_tx->>'expense_id')::uuid where id=v_split;
  else
    if abs(v_sum-p_owner_share)>0.02 or exists(select 1 from public.split_participants where split_expense_id=v_split and direction<>'i_owe') then raise exception 'Your share must match the amount owed';end if;
  end if;
  return jsonb_build_object('split_expense_id',v_split,'transaction_id',v_tx->>'expense_id');
end $$;
revoke all on function public.find_spendwise_user_by_email(text) from public,anon;
grant execute on function public.find_spendwise_user_by_email(text) to authenticated;
revoke all on function public.create_split_expense(text,numeric,text,text,date,text,numeric,jsonb) from public,anon;
grant execute on function public.create_split_expense(text,numeric,text,text,date,text,numeric,jsonb) to authenticated;

create or replace function public.touch_savings_goal_updated_at()
returns trigger language plpgsql set search_path=public as $$
begin new.updated_at:=now();return new;end $$;
drop trigger if exists savings_goals_touch_updated_at on public.savings_goals;
create trigger savings_goals_touch_updated_at before update on public.savings_goals for each row execute function public.touch_savings_goal_updated_at();

create or replace function public.create_savings_goal(p_title text,p_category text,p_target_amount numeric,p_target_date date default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_id uuid;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if length(trim(coalesce(p_title,''))) not between 1 and 120 or p_target_amount is null or p_target_amount<=0 then raise exception 'Enter a goal name and positive target';end if;
  insert into public.savings_goals(user_id,title,category,target_amount,target_date)
  values(v_user,trim(p_title),coalesce(nullif(trim(p_category),''),'General'),p_target_amount,p_target_date)
  returning id into v_id;return v_id;
end $$;

create or replace function public.adjust_savings_goal(p_goal_id uuid,p_amount numeric,p_direction text default 'contribution')
returns numeric language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_goal public.savings_goals%rowtype;v_new numeric(12,2);v_today date:=(now() at time zone 'Asia/Kolkata')::date;v_month date;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if p_amount is null or p_amount<=0 or p_direction not in ('contribution','withdrawal') then raise exception 'Invalid goal adjustment';end if;
  select * into v_goal from public.savings_goals where id=p_goal_id and user_id=v_user and status<>'archived' for update;
  if not found then raise exception 'Savings goal was not found';end if;
  v_new:=case when p_direction='contribution' then v_goal.balance+p_amount else v_goal.balance-p_amount end;
  if v_new<0 then raise exception 'Withdrawal exceeds the saved goal balance';end if;
  if p_direction='contribution' and v_goal.status='completed' then raise exception 'This goal is complete';end if;
  v_month:=date_trunc('month',v_today)::date;
  perform public.refresh_my_budget_month(v_month);
  if p_direction='contribution' then
    if p_amount>(select pool_remaining from public.budget_months where user_id=v_user and month_start=v_month) then raise exception 'Contribution exceeds your available flexible pool';end if;
    insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason) values(v_user,v_month,v_today,-p_amount,'goal_contribution');
  else
    insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason) values(v_user,v_month,v_today,p_amount,'goal_contribution');
  end if;
  update public.savings_goals set balance=v_new,status=case when v_new>=target_amount then 'completed' when status='completed' then 'active' else status end where id=p_goal_id;
  insert into public.savings_goal_events(user_id,goal_id,amount,direction) values(v_user,p_goal_id,p_amount,p_direction);
  perform public.refresh_my_budget_month(v_month);
  return v_new;
end $$;

create or replace function public.archive_savings_goal(p_goal_id uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  update public.savings_goals set status='archived' where id=p_goal_id and user_id=auth.uid() and balance=0 and status<>'archived';
  if not found then raise exception 'Withdraw the remaining goal balance before archiving';end if;
end $$;

revoke all on function public.create_savings_goal(text,text,numeric,date) from public,anon;
grant execute on function public.create_savings_goal(text,text,numeric,date) to authenticated;
revoke all on function public.adjust_savings_goal(uuid,numeric,text) from public,anon;
grant execute on function public.adjust_savings_goal(uuid,numeric,text) to authenticated;
revoke all on function public.archive_savings_goal(uuid) from public,anon;
grant execute on function public.archive_savings_goal(uuid) to authenticated;
