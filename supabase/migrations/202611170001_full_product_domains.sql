-- Full SpendWise release domains. Financial amounts use NUMERIC, never floats.

create table if not exists public.transaction_import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  source text not null check (source in ('csv','pdf','receipt','notification')),
  status text not null default 'review' check (status in ('processing','review','completed','failed')),
  row_count integer not null default 0 check (row_count >= 0),
  error_summary text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.transaction_candidates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  batch_id uuid references public.transaction_import_batches(id) on delete cascade,
  source text not null check (source in ('csv','pdf','receipt','notification')),
  merchant text not null default '',
  description text not null default '',
  category text not null default 'Others',
  amount numeric(12,2) not null check (amount > 0),
  direction text not null default 'expense' check (direction in ('expense','income')),
  occurred_on date not null,
  confidence numeric(5,4) not null default 0.5000 check (confidence between 0 and 1),
  original_reference text,
  idempotency_key text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','duplicate')),
  transaction_id uuid references public.expenses(id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index if not exists transaction_candidates_review on public.transaction_candidates(user_id,status,created_at desc);
drop index if exists public.transaction_candidates_idempotency;
alter table public.transaction_candidates add column if not exists possible_duplicate boolean not null default false;
alter table public.expenses add column if not exists import_batch_id uuid references public.transaction_import_batches(id) on delete set null;

create table if not exists public.income_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  description text not null,
  amount numeric(12,2) not null check (amount > 0),
  received_on date not null,
  source text not null default 'manual',
  idempotency_key text,
  created_at timestamptz not null default now()
);
create unique index if not exists income_transactions_idempotency on public.income_transactions(user_id,idempotency_key) where idempotency_key is not null;
alter table public.transaction_candidates add column if not exists income_transaction_id uuid references public.income_transactions(id) on delete set null;

do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid='public.budget_adjustments'::regclass and contype='c' and pg_get_constraintdef(oid) like '%reason%'
  loop execute format('alter table public.budget_adjustments drop constraint %I',c.conname); end loop;
  alter table public.budget_adjustments add constraint budget_adjustments_reason_check check(reason in ('income_change','locker_change','income_received','commitment_change'));
end $$;


create or replace function public.apply_commitment_budget_adjustment()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_user uuid; v_today date; v_month date; v_delta numeric(12,2):=0; v_old numeric(12,2):=0; v_new numeric(12,2):=0;
begin
  v_today:=(now() at time zone 'Asia/Kolkata')::date;v_month:=date_trunc('month',v_today)::date;
  if tg_op<>'INSERT' and old.status='active' and date_trunc('month',old.due_date)::date=v_month then v_old:=old.amount;end if;
  if tg_op<>'DELETE' and new.status='active' and date_trunc('month',new.due_date)::date=v_month then v_new:=new.amount;end if;
  if tg_op='DELETE' then v_user:=old.user_id;else v_user:=new.user_id;end if;
  v_delta:=v_old-v_new;
  if v_delta<>0 then
    perform public.refresh_my_budget_month(v_month);
    insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason) values(v_user,v_month,v_today,v_delta,'commitment_change');
    perform public.refresh_my_budget_month(v_month);
  end if;
  if tg_op='DELETE' then return old;end if;return new;
end $$;
drop trigger if exists financial_commitments_budget_adjustment on public.financial_commitments;
create trigger financial_commitments_budget_adjustment after insert or update of amount,due_date,status or delete on public.financial_commitments
for each row execute function public.apply_commitment_budget_adjustment();

-- Apply the rollout reservation only to budget months created by this migration.
-- A rerun cannot subtract the same commitments a second time.
with seeded_months as (
  insert into public.budget_months(user_id,month_start,opening_spend,opening_pool,pool_remaining)
  select p.id,date_trunc('month',current_date)::date,
    greatest(coalesce(p.current_month_spent,0)-coalesce(e.month_spend,0),0),
    greatest(coalesce(p.monthly_income,0)-coalesce(a.locked,0)-greatest(coalesce(p.current_month_spent,0)-coalesce(e.month_spend,0),0),0),
    greatest(coalesce(p.monthly_income,0)-coalesce(a.locked,0)-greatest(coalesce(p.current_month_spent,0)-coalesce(e.month_spend,0),0),0)
  from public.profiles p
  left join lateral (select sum(x.amount) as month_spend from public.expenses x where x.user_id=p.id and x.expense_day>=date_trunc('month',current_date)::date and x.expense_day<date_trunc('month',current_date)::date+interval '1 month') e on true
  left join lateral (select sum(x.amount) as locked from public.allocations x where x.user_id=p.id) a on true
  where exists(select 1 from public.financial_commitments c where c.user_id=p.id and c.status='active' and date_trunc('month',c.due_date)::date=date_trunc('month',current_date)::date)
  on conflict(user_id,month_start) do nothing
  returning user_id
)
insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason)
select c.user_id,date_trunc('month',current_date)::date,current_date,-sum(c.amount),'commitment_change'
from public.financial_commitments c join seeded_months s on s.user_id=c.user_id
where c.status='active' and date_trunc('month',c.due_date)::date=date_trunc('month',current_date)::date
group by c.user_id
having sum(c.amount)>0;
create table if not exists public.category_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  month_start date not null,
  limit_amount numeric(12,2) not null check (limit_amount >= 0),
  rollover boolean not null default false,
  created_at timestamptz not null default now(),
  unique(user_id,category,month_start),
  check (extract(day from month_start)=1)
);

alter table public.allocations
  add column if not exists target_amount numeric(12,2) not null default 0 check(target_amount>=0),
  add column if not exists target_date date,
  add column if not exists monthly_contribution numeric(12,2) not null default 0 check(monthly_contribution>=0),
  add column if not exists goal_category text not null default 'General';
create table if not exists public.goal_contributions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  allocation_id uuid not null references public.allocations(id) on delete cascade,
  amount numeric(12,2) not null check(amount>0),
  direction text not null check(direction in ('contribution','withdrawal')),
  created_at timestamptz not null default now()
);
create index if not exists goal_contributions_owner_time on public.goal_contributions(user_id,created_at desc);

alter table public.financial_commitments
  add column if not exists is_subscription boolean not null default false,
  add column if not exists merchant text,
  add column if not exists reminder_days integer not null default 2 check (reminder_days between 0 and 30),
  add column if not exists last_paid_on date;

create table if not exists public.salary_allocation_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'Salary day plan',
  rules jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.salary_plan_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  template_id uuid references public.salary_allocation_templates(id) on delete set null,
  income_amount numeric(12,2) not null check(income_amount>0),
  confirmed_on date not null default current_date,
  created_at timestamptz not null default now()
);
create table if not exists public.salary_plan_allocations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid not null references public.salary_plan_runs(id) on delete cascade,
  name text not null,
  kind text not null check(kind in ('bill','goal','spend','reserve')),
  amount numeric(12,2) not null check(amount>=0),
  created_at timestamptz not null default now()
);
create table if not exists public.expected_income_schedule (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Expected income',
  amount numeric(12,2) not null check(amount>0),
  next_date date not null,
  recurrence text not null default 'monthly' check(recurrence in ('once','weekly','biweekly','monthly')),
  delay_risk_days integer not null default 0 check(delay_risk_days between 0 and 31),
  reliability text not null default 'medium' check(reliability in ('low','medium','high')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- The client upserts the single expected income schedule by user_id. Keep the
-- conflict target unconditional so PostgREST can infer it for ON CONFLICT.
create unique index if not exists expected_income_one_active on public.expected_income_schedule(user_id);

create or replace function public.touch_financial_updated_at()
returns trigger language plpgsql set search_path=public as $$
begin
  new.updated_at:=now();
  return new;
end $$;
-- These triggers are attached after all target tables have been created below.

drop trigger if exists commitments_touch_updated_at on public.financial_commitments;
create trigger commitments_touch_updated_at before update on public.financial_commitments for each row execute function public.touch_financial_updated_at();
drop trigger if exists scenarios_touch_updated_at on public.purchase_simulations;
create trigger scenarios_touch_updated_at before update on public.purchase_simulations for each row execute function public.touch_financial_updated_at();
drop trigger if exists expected_income_touch_updated_at on public.expected_income_schedule;
create trigger expected_income_touch_updated_at before update on public.expected_income_schedule for each row execute function public.touch_financial_updated_at();

create or replace function public.confirm_salary_plan(p_income numeric,p_rules jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_template uuid;v_run uuid;v_rule jsonb;v_total numeric(7,2):=0;v_amount numeric(12,2);v_kind text;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if p_income is null or p_income<=0 or jsonb_typeof(p_rules)<>'array' or jsonb_array_length(p_rules)<1 or jsonb_array_length(p_rules)>30 then raise exception 'Invalid salary plan';end if;
  for v_rule in select * from jsonb_array_elements(p_rules) loop
    v_total:=v_total+coalesce((v_rule->>'percentage')::numeric,0);
    v_amount:=coalesce((v_rule->>'amount')::numeric,0);v_kind:=v_rule->>'kind';
    if length(trim(coalesce(v_rule->>'name','')))<1 or v_amount<0 or v_kind not in ('bill','goal','spend','reserve') then raise exception 'Invalid plan allocation';end if;
  end loop;
  if v_total>100.00 then raise exception 'Salary allocation cannot exceed income';end if;
  insert into public.salary_allocation_templates(user_id,name,rules) values(v_user,'Salary day allocation',p_rules) returning id into v_template;
  insert into public.salary_plan_runs(user_id,template_id,income_amount) values(v_user,v_template,p_income) returning id into v_run;
  for v_rule in select * from jsonb_array_elements(p_rules) loop
    insert into public.salary_plan_allocations(user_id,run_id,name,kind,amount)
    values(v_user,v_run,trim(v_rule->>'name'),v_rule->>'kind',coalesce((v_rule->>'amount')::numeric,0));
  end loop;
  return v_run;
end $$;
revoke all on function public.confirm_salary_plan(numeric,jsonb) from public,anon;
grant execute on function public.confirm_salary_plan(numeric,jsonb) to authenticated;

create or replace function public.adjust_goal_contribution(p_allocation_id uuid,p_amount numeric,p_direction text default 'contribution')
returns numeric language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_goal public.allocations%rowtype;v_new numeric(12,2);
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if p_amount is null or p_amount<=0 or p_direction not in ('contribution','withdrawal') then raise exception 'Invalid goal adjustment';end if;
  select * into v_goal from public.allocations where id=p_allocation_id and user_id=v_user for update;
  if not found then raise exception 'Goal was not found';end if;
  v_new:=case when p_direction='contribution' then v_goal.amount+p_amount else v_goal.amount-p_amount end;
  if v_new<0 then raise exception 'Withdrawal exceeds the current goal balance';end if;
  if p_direction='contribution' and v_goal.target_amount>0 and v_new>v_goal.target_amount then raise exception 'Contribution would exceed the goal target';end if;
  if p_direction='contribution' then
    perform public.refresh_my_budget_month(date_trunc('month',(now() at time zone 'Asia/Kolkata')::date)::date);
    if p_amount>(select pool_remaining from public.budget_months where user_id=v_user and month_start=date_trunc('month',(now() at time zone 'Asia/Kolkata')::date)::date) then raise exception 'Contribution exceeds your available flexible pool';end if;
  end if;
  update public.allocations set amount=v_new where id=p_allocation_id;
  insert into public.goal_contributions(user_id,allocation_id,amount,direction) values(v_user,p_allocation_id,p_amount,p_direction);
  return v_new;
end $$;
revoke all on function public.adjust_goal_contribution(uuid,numeric,text) from public,anon;
grant execute on function public.adjust_goal_contribution(uuid,numeric,text) to authenticated;

create table if not exists public.financial_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  account_type text not null check (account_type in ('bank','cash','wallet','credit_card','investment','loan','other')),
  opening_balance numeric(12,2) not null default 0,
  current_balance numeric(12,2) not null default 0,
  currency char(3) not null default 'INR',
  is_manual boolean not null default true,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

drop trigger if exists accounts_touch_updated_at on public.financial_accounts;
create trigger accounts_touch_updated_at before update on public.financial_accounts for each row execute function public.touch_financial_updated_at();

create table if not exists public.financial_positions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  position_type text not null check (position_type in ('asset','liability')),
  category text not null default 'other',
  amount numeric(14,2) not null check (amount >= 0),
  as_of date not null default current_date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists positions_touch_updated_at on public.financial_positions;
create trigger positions_touch_updated_at before update on public.financial_positions for each row execute function public.touch_financial_updated_at();
create table if not exists public.net_worth_snapshots (
  user_id uuid not null references auth.users(id) on delete cascade,
  snapshot_month date not null,
  assets numeric(14,2) not null default 0,
  liabilities numeric(14,2) not null default 0,
  net_worth numeric(14,2) not null default 0,
  created_at timestamptz not null default now(),
  primary key(user_id,snapshot_month)
);

create table if not exists public.money_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  challenge_type text not null check (challenge_type in ('under_budget','category_cap','save_amount','no_category')),
  category text,
  target_amount numeric(12,2) not null default 0 check (target_amount >= 0),
  starts_on date not null default current_date,
  ends_on date not null,
  status text not null default 'active' check (status in ('active','completed','paused','failed')),
  progress numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create table if not exists public.expense_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  trip_start date,
  trip_end date,
  created_at timestamptz not null default now()
);
create table if not exists public.split_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid references public.expense_groups(id) on delete set null,
  title text not null,
  total_amount numeric(12,2) not null check (total_amount > 0),
  paid_by text not null default 'Me',
  category text not null default 'Others',
  occurred_on date not null default current_date,
  transaction_id uuid references public.expenses(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.split_participants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  split_expense_id uuid not null references public.split_expenses(id) on delete cascade,
  participant_name text not null,
  amount_owed numeric(12,2) not null check (amount_owed >= 0),
  amount_paid numeric(12,2) not null default 0 check (amount_paid >= 0 and amount_paid <= amount_owed),
  settled_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.split_participants add column if not exists direction text not null default 'owed_to_me' check(direction in ('owed_to_me','i_owe'));
create table if not exists public.split_settlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  split_participant_id uuid not null references public.split_participants(id) on delete cascade,
  amount numeric(12,2) not null check(amount>0),
  idempotency_key text not null,
  settled_at timestamptz not null default now(),
  unique(user_id,idempotency_key)
);
create index if not exists split_participants_open on public.split_participants(user_id,settled_at);

create table if not exists public.forecast_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  generated_at timestamptz not null default now(),
  horizon_days integer not null check (horizon_days between 1 and 366),
  confidence text not null check (confidence in ('low','medium','high')),
  inputs jsonb not null,
  daily_projection jsonb not null
);

create table if not exists public.financial_insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  insight_type text not null,
  title text not null,
  body text not null,
  severity text not null default 'info' check (severity in ('info','positive','warning')),
  data jsonb not null default '{}'::jsonb,
  period_start date,
  period_end date,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists financial_insights_period_key
  on public.financial_insights(user_id,insight_type,period_start,period_end);

-- Append-only audit log and balanced journal postings for every real transaction.
create table if not exists public.journal_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  account_type text not null check(account_type in ('asset','liability','equity','income','expense')),
  created_at timestamptz not null default now()
);
create unique index if not exists journal_accounts_owner_name on public.journal_accounts(user_id,account_type,name);
create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null,
  source_reference text not null,
  entry_type text not null check(entry_type in ('posting','reversal')),
  description text not null,
  entry_date date not null,
  created_at timestamptz not null default now()
);
create table if not exists public.journal_lines (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.journal_entries(id) on delete cascade,
  account_id uuid not null references public.journal_accounts(id),
  side text not null check(side in ('debit','credit')),
  amount numeric(14,2) not null check(amount>0),
  created_at timestamptz not null default now()
);
create index if not exists journal_entries_owner_date on public.journal_entries(user_id,entry_date desc);
create index if not exists journal_lines_entry on public.journal_lines(entry_id);
create table if not exists public.financial_audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entity text not null,
  entity_id text not null,
  action text not null check(action in ('insert','update','delete')),
  previous_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);

-- Every new product record is private to its signed-in owner.
do $$
declare t text;
begin
  foreach t in array array[
    'transaction_import_batches','transaction_candidates','category_budgets','goal_contributions',
    'salary_allocation_templates','salary_plan_runs','salary_plan_allocations','expected_income_schedule','financial_accounts','financial_positions',
    'net_worth_snapshots','money_challenges','expense_groups','split_expenses',
    'split_participants','split_settlements','forecast_snapshots','financial_insights','income_transactions',
    'journal_accounts','journal_entries','financial_audit_log'
  ] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('drop policy if exists %I on public.%I', 'Owner manages '||t, t);
    execute format('create policy %I on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)', 'Owner manages '||t, t);
    execute format('grant select,insert,update,delete on public.%I to authenticated',t);
    execute format('revoke all on public.%I from anon',t);
  end loop;
end $$;
-- Ledger state changes must use the audited RPCs; clients can only review candidates and read journal/history records.
drop policy if exists "Owner manages transaction_candidates" on public.transaction_candidates;
drop policy if exists "Owners read transaction candidates" on public.transaction_candidates;
create policy "Owners read transaction candidates" on public.transaction_candidates for select to authenticated using(auth.uid()=user_id);
create policy "Owners add pending transaction candidates" on public.transaction_candidates for insert to authenticated with check(auth.uid()=user_id and status='pending');
create policy "Owners edit pending transaction candidates" on public.transaction_candidates for update to authenticated using(auth.uid()=user_id and status='pending') with check(auth.uid()=user_id and status='pending');
revoke delete on public.transaction_candidates from authenticated;

drop policy if exists "Owner manages goal_contributions" on public.goal_contributions;
create policy "Owners read goal contributions" on public.goal_contributions for select to authenticated using(auth.uid()=user_id);
revoke insert,update,delete on public.goal_contributions from authenticated;

drop policy if exists "Owner manages income_transactions" on public.income_transactions;
create policy "Owners read income transactions" on public.income_transactions for select to authenticated using(auth.uid()=user_id);
revoke insert,update,delete on public.income_transactions from authenticated;

drop policy if exists "Owner manages split_settlements" on public.split_settlements;
create policy "Owners read split settlements" on public.split_settlements for select to authenticated using(auth.uid()=user_id);
revoke insert,update,delete on public.split_settlements from authenticated;
drop policy if exists "Owner manages split_participants" on public.split_participants;
create policy "Owners read split participants" on public.split_participants for select to authenticated using(auth.uid()=user_id);
revoke insert,update,delete on public.split_participants from authenticated;
drop policy if exists "Owner manages split_expenses" on public.split_expenses;
create policy "Owners read split expenses" on public.split_expenses for select to authenticated using(auth.uid()=user_id);
revoke insert,update,delete on public.split_expenses from authenticated;
drop policy if exists "Owner manages expense_groups" on public.expense_groups;
create policy "Owners read expense groups" on public.expense_groups for select to authenticated using(auth.uid()=user_id);
revoke insert,update,delete on public.expense_groups from authenticated;

drop policy if exists "Owner manages financial_commitments" on public.financial_commitments;
drop policy if exists "Users manage their financial commitments" on public.financial_commitments;
drop policy if exists "Users manage their purchase simulations" on public.purchase_simulations;
drop policy if exists "Owner manages purchase_simulations" on public.purchase_simulations;
create policy "Owners read purchase simulations" on public.purchase_simulations for select to authenticated using(auth.uid()=user_id);
create policy "Owners create purchase simulations" on public.purchase_simulations for insert to authenticated with check(auth.uid()=user_id and status='considering');
create policy "Owners update purchase simulations" on public.purchase_simulations for update to authenticated using(auth.uid()=user_id and status='considering') with check(auth.uid()=user_id and status in ('considering','purchased','dismissed'));
create policy "Owners delete purchase simulations" on public.purchase_simulations for delete to authenticated using(auth.uid()=user_id);
create policy "Owners read financial commitments" on public.financial_commitments for select to authenticated using(auth.uid()=user_id);
create policy "Owners add active financial commitments" on public.financial_commitments for insert to authenticated with check(auth.uid()=user_id and status='active');
create policy "Owners update active financial commitments" on public.financial_commitments for update to authenticated using(auth.uid()=user_id and status='active') with check(auth.uid()=user_id and status='active');
create policy "Owners delete financial commitments" on public.financial_commitments for delete to authenticated using(auth.uid()=user_id);

alter table public.journal_lines enable row level security;
drop policy if exists "Owners read journal lines" on public.journal_lines;
create policy "Owners read journal lines" on public.journal_lines for select to authenticated
  using (exists(select 1 from public.journal_entries e where e.id=journal_lines.entry_id and e.user_id=auth.uid()));
revoke insert,update,delete on public.journal_accounts,public.journal_entries,public.journal_lines,public.financial_audit_log from authenticated;
grant select on public.journal_accounts,public.journal_entries,public.journal_lines,public.financial_audit_log to authenticated;

create or replace function public.write_journal_pair(p_user uuid,p_source text,p_reference text,p_description text,p_date date,p_amount numeric,p_debit_name text,p_debit_type text,p_credit_name text,p_credit_type text,p_event_type text)
returns void language plpgsql security definer set search_path=public as $$
declare v_debit uuid;v_credit uuid;v_entry uuid;
begin
  if p_amount is null or p_amount<=0 then return;end if;
  insert into public.journal_accounts(user_id,name,account_type) values(p_user,p_debit_name,p_debit_type)
  on conflict(user_id,account_type,name) do update set name=excluded.name returning id into v_debit;
  insert into public.journal_accounts(user_id,name,account_type) values(p_user,p_credit_name,p_credit_type)
  on conflict(user_id,account_type,name) do update set name=excluded.name returning id into v_credit;
  insert into public.journal_entries(user_id,source,source_reference,entry_type,description,entry_date)
  values(p_user,p_source,p_reference,p_event_type,p_description,p_date) returning id into v_entry;
  insert into public.journal_lines(entry_id,account_id,side,amount) values
    (v_entry,v_debit,'debit',p_amount),(v_entry,v_credit,'credit',p_amount);
end $$;

create or replace function public.journal_expense_changes()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_exp public.expenses%rowtype;v_old_debit text;v_old_credit text;v_name text;
begin
  if tg_op='UPDATE' or tg_op='DELETE' then
    v_exp:=old;v_old_debit:='Expense · '||coalesce(v_exp.category,'Others');v_old_credit:='Cash & bank';
    perform public.write_journal_pair(v_exp.user_id,'expense',v_exp.id::text,'Reversal · '||coalesce(v_exp.expense,v_exp.category),coalesce(v_exp.expense_day,v_exp.expense_date::date,current_date),v_exp.amount,v_old_credit,'asset',v_old_debit,'expense','reversal');
    insert into public.financial_audit_log(user_id,entity,entity_id,action,previous_data,new_data)
    values(v_exp.user_id,'expense',v_exp.id::text,lower(tg_op),to_jsonb(old),case when tg_op='UPDATE' then to_jsonb(new) else null end);
  end if;
  if tg_op='INSERT' or tg_op='UPDATE' then
    v_exp:=new;v_name:='Expense · '||coalesce(v_exp.category,'Others');
    perform public.write_journal_pair(v_exp.user_id,'expense',v_exp.id::text,coalesce(v_exp.expense,v_exp.category),coalesce(v_exp.expense_day,v_exp.expense_date::date,current_date),v_exp.amount,v_name,'expense','Cash & bank','asset','posting');
    if tg_op='INSERT' then insert into public.financial_audit_log(user_id,entity,entity_id,action,new_data) values(v_exp.user_id,'expense',v_exp.id::text,'insert',to_jsonb(new));end if;
    return new;
  end if;
  return old;
end $$;
create or replace function public.journal_income_insert()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  perform public.write_journal_pair(new.user_id,'income',new.id::text,new.description,new.received_on,new.amount,'Cash & bank','asset','Income · '||coalesce(new.source,'manual'),'income','posting');
  insert into public.financial_audit_log(user_id,entity,entity_id,action,new_data) values(new.user_id,'income',new.id::text,'insert',to_jsonb(new));
  return new;
end $$;
drop trigger if exists expenses_journal_changes on public.expenses;
create trigger expenses_journal_changes after insert or update or delete on public.expenses for each row execute function public.journal_expense_changes();
drop trigger if exists income_transactions_journal_insert on public.income_transactions;
create trigger income_transactions_journal_insert after insert on public.income_transactions for each row execute function public.journal_income_insert();
revoke all on function public.write_journal_pair(uuid,text,text,text,date,numeric,text,text,text,text,text) from public,anon,authenticated;
revoke all on function public.journal_expense_changes() from public,anon,authenticated;
revoke all on function public.journal_income_insert() from public,anon,authenticated;

create or replace function public.approve_transaction_candidate(p_candidate_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid(); v_candidate public.transaction_candidates%rowtype; v_tx uuid;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  select * into v_candidate from public.transaction_candidates where id=p_candidate_id and user_id=v_user for update;
  if not found or v_candidate.status <> 'pending' then raise exception 'Candidate is not available for review'; end if;
  if v_candidate.occurred_on>(now() at time zone 'Asia/Kolkata')::date then raise exception 'Future-dated transaction candidates cannot be approved';end if;
  if v_candidate.direction='income' then
    perform public.refresh_my_budget_month(date_trunc('month',v_candidate.occurred_on)::date);
    insert into public.income_transactions(user_id,description,amount,received_on,source,idempotency_key)
    values(v_user,coalesce(nullif(v_candidate.merchant,''),v_candidate.description),v_candidate.amount,v_candidate.occurred_on,v_candidate.source,v_candidate.idempotency_key)
    on conflict do nothing returning id into v_tx;
    if v_tx is not null then
      insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason)
      values(v_user,date_trunc('month',v_candidate.occurred_on)::date,v_candidate.occurred_on,v_candidate.amount,'income_received');
      perform public.refresh_my_budget_month(date_trunc('month',v_candidate.occurred_on)::date);
    end if;
  else
    insert into public.expenses(user_id,expense,category,amount,expense_date,is_recurring,source,confidence,original_reference,idempotency_key,import_batch_id)
    values(v_user,coalesce(nullif(v_candidate.merchant,''),v_candidate.description,v_candidate.category),v_candidate.category,v_candidate.amount,
      v_candidate.occurred_on::timestamptz,false,v_candidate.source,v_candidate.confidence,v_candidate.original_reference,
      v_candidate.idempotency_key,v_candidate.batch_id)
    on conflict do nothing returning id into v_tx;
    if v_tx is not null then perform public.refresh_my_budget_month(date_trunc('month',v_candidate.occurred_on)::date); end if;
  end if;
  update public.transaction_candidates set status=case when v_tx is null then 'duplicate' else 'approved' end,
    transaction_id=case when v_candidate.direction='expense' then v_tx else null end,
    income_transaction_id=case when v_candidate.direction='income' then v_tx else null end,
    reviewed_at=now() where id=p_candidate_id;
  return jsonb_build_object('transaction_id',v_tx,'duplicate',v_tx is null,'direction',v_candidate.direction);
end $$;

create or replace function public.reject_transaction_candidate(p_candidate_id uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  update public.transaction_candidates set status='rejected',reviewed_at=now()
  where id=p_candidate_id and user_id=auth.uid() and status='pending';
  if not found then raise exception 'Candidate is not available for review'; end if;
end $$;

create or replace function public.record_income_entry(p_description text,p_amount numeric,p_received_on date default current_date)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_id uuid;v_month date;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if p_amount is null or p_amount<=0 then raise exception 'Income amount must be greater than zero';end if;
  if p_received_on>(now() at time zone 'Asia/Kolkata')::date then raise exception 'Income can only be recorded after it is received';end if;
  v_month:=date_trunc('month',p_received_on)::date;perform public.refresh_my_budget_month(v_month);
  insert into public.income_transactions(user_id,description,amount,received_on,source,idempotency_key)
  values(v_user,coalesce(nullif(trim(p_description),''),'Income'),p_amount,p_received_on,'manual','manual-income-'||gen_random_uuid()::text) returning id into v_id;
  insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason) values(v_user,v_month,p_received_on,p_amount,'income_received');
  perform public.refresh_my_budget_month(v_month);return v_id;
end $$;

create or replace function public.pay_financial_commitment(p_commitment_id uuid,p_paid_on date default current_date)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_item public.financial_commitments%rowtype;v_entry jsonb;v_next date;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  select * into v_item from public.financial_commitments where id=p_commitment_id and user_id=v_user and status='active' for update;
  if not found then raise exception 'Active commitment was not found';end if;
  v_entry:=public.log_budget_expense(v_item.title,v_item.category,v_item.amount,p_paid_on,false);
  if v_item.recurrence='weekly' then v_next:=v_item.due_date+7;
  elsif v_item.recurrence='monthly' then v_next:=(v_item.due_date+interval '1 month')::date;
  elsif v_item.recurrence='yearly' then v_next:=(v_item.due_date+interval '1 year')::date;
  else v_next:=null;end if;
  update public.financial_commitments set status=case when v_next is null then 'paid' else 'active' end,
    due_date=coalesce(v_next,due_date),last_paid_on=p_paid_on,updated_at=now() where id=p_commitment_id;
  return jsonb_build_object('expense_id',v_entry->>'expense_id','next_due_date',v_next);
end $$;

create or replace function public.create_split_expense(p_title text,p_total numeric,p_category text,p_paid_by text,p_occurred_on date,p_group_name text,p_owner_share numeric,p_participants jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_group uuid;v_split uuid;v_tx jsonb;v_row jsonb;v_sum numeric(12,2):=0;v_direction text;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  if p_total is null or p_total<=0 or p_owner_share<0 or p_owner_share>p_total then raise exception 'Invalid split amounts';end if;
  if jsonb_typeof(p_participants)<>'array' or jsonb_array_length(p_participants)>50 then raise exception 'Invalid split participants';end if;
  if nullif(trim(p_group_name),'') is not null then
    insert into public.expense_groups(user_id,name) values(v_user,trim(p_group_name)) returning id into v_group;
  end if;
  insert into public.split_expenses(user_id,group_id,title,total_amount,paid_by,category,occurred_on)
  values(v_user,v_group,coalesce(nullif(trim(p_title),''),'Shared expense'),p_total,coalesce(nullif(trim(p_paid_by),''),'Me'),coalesce(nullif(trim(p_category),''),'Others'),coalesce(p_occurred_on,current_date)) returning id into v_split;
  for v_row in select * from jsonb_array_elements(p_participants) loop
    v_direction:=v_row->>'direction';
    if v_direction not in ('owed_to_me','i_owe') then raise exception 'Invalid split direction';end if;
    if coalesce((v_row->>'amount')::numeric,0)<0 then raise exception 'Invalid share';end if;
    v_sum:=v_sum+(v_row->>'amount')::numeric;
    insert into public.split_participants(user_id,split_expense_id,participant_name,amount_owed,direction)
    values(v_user,v_split,left(coalesce(nullif(trim(v_row->>'name'),''),'Friend'),100),(v_row->>'amount')::numeric,v_direction);
  end loop;
  if coalesce(p_paid_by,'Me')='Me' then
    if abs(v_sum+p_owner_share-p_total)>0.02 or exists(select 1 from public.split_participants where split_expense_id=v_split and direction<>'owed_to_me') then raise exception 'Friend shares and your share must add up to the expense total';end if;
  else
    if abs(v_sum-p_owner_share)>0.02 or exists(select 1 from public.split_participants where split_expense_id=v_split and direction<>'i_owe') then raise exception 'Your share must match the amount owed';end if;
  end if;
  if coalesce(p_paid_by,'Me')='Me' then
    v_tx:=public.log_budget_expense(coalesce(nullif(trim(p_title),''),'Shared expense'),coalesce(nullif(trim(p_category),''),'Others'),p_total,coalesce(p_occurred_on,current_date),false);
    update public.split_expenses set transaction_id=(v_tx->>'expense_id')::uuid where id=v_split;
  end if;
  return jsonb_build_object('split_expense_id',v_split,'transaction_id',v_tx->>'expense_id');
end $$;

create or replace function public.record_split_payment(p_participant_id uuid,p_amount numeric,p_idempotency_key text default gen_random_uuid()::text)
returns numeric language plpgsql security definer set search_path=public as $$
declare v_paid numeric;v_row public.split_participants%rowtype;v_expense public.split_expenses%rowtype;v_user uuid:=auth.uid();v_month date;v_today date;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if p_amount is null or p_amount<=0 then raise exception 'Payment must be positive'; end if;
  select * into v_row from public.split_participants where id=p_participant_id and user_id=v_user for update;
  if not found then raise exception 'Split record is unavailable';end if;
  if exists(select 1 from public.split_settlements where user_id=v_user and idempotency_key=p_idempotency_key) then return v_row.amount_paid;end if;
  if v_row.direction='i_owe' then
    perform public.refresh_my_budget_month(date_trunc('month',(now() at time zone 'Asia/Kolkata')::date)::date);
    if p_amount>(select pool_remaining from public.budget_months where user_id=v_user and month_start=date_trunc('month',(now() at time zone 'Asia/Kolkata')::date)::date) then raise exception 'Settlement exceeds your available flexible pool';end if;
  end if;
  insert into public.split_settlements(user_id,split_participant_id,amount,idempotency_key)
    values(v_user,p_participant_id,p_amount,p_idempotency_key) on conflict(user_id,idempotency_key) do nothing;
  if not found then return v_row.amount_paid;end if;
  if v_row.amount_paid+p_amount>v_row.amount_owed then raise exception 'Payment exceeds the remaining balance';end if;
  update public.split_participants set amount_paid=amount_paid+p_amount,
    settled_at=case when amount_paid+p_amount>=amount_owed then now() else null end
  where id=p_participant_id returning amount_paid into v_paid;
  if v_row.direction='i_owe' then
    select * into v_expense from public.split_expenses where id=v_row.split_expense_id and user_id=v_user;
    perform public.log_budget_expense(v_expense.title,v_expense.category,p_amount,(now() at time zone 'Asia/Kolkata')::date,false);
  else
    v_today:=(now() at time zone 'Asia/Kolkata')::date;v_month:=date_trunc('month',v_today)::date;
    perform public.refresh_my_budget_month(v_month);
    insert into public.income_transactions(user_id,description,amount,received_on,source,idempotency_key)
    values(v_user,'Split repayment · '||v_row.participant_name,p_amount,v_today,'split',p_idempotency_key);
    insert into public.budget_adjustments(user_id,month_start,effective_on,amount,reason) values(v_user,v_month,v_today,p_amount,'income_received');
    perform public.refresh_my_budget_month(v_month);
  end if;
  return v_paid;
end $$;

create or replace function public.apply_purchase_simulation_to_ledger(p_simulation_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_user uuid:=auth.uid();v_item public.purchase_simulations%rowtype;v_expense uuid;
begin
  if v_user is null then raise exception 'Authentication required';end if;
  select * into v_item from public.purchase_simulations where id=p_simulation_id and user_id=v_user and status='considering' for update;
  if not found then raise exception 'Purchase scenario is not available';end if;
  if v_item.planned_for>(now() at time zone 'Asia/Kolkata')::date then raise exception 'Record the purchase after you have made it';end if;
  if exists(select 1 from public.expenses where user_id=v_user and idempotency_key='purchase-simulation-'||v_item.id) then
    update public.purchase_simulations set status='purchased',updated_at=now() where id=v_item.id;
    select id into v_expense from public.expenses where user_id=v_user and idempotency_key='purchase-simulation-'||v_item.id;
    return jsonb_build_object('expense_id',v_expense,'simulation_id',v_item.id);
  end if;
  insert into public.expenses(user_id,expense,category,amount,expense_date,is_recurring,source,confidence,original_reference,idempotency_key)
  values(v_user,v_item.title,'Shopping',v_item.amount,(now() at time zone 'Asia/Kolkata')::date::timestamptz,false,'manual',1.0,'purchase-simulation:'||v_item.id,'purchase-simulation-'||v_item.id)
  on conflict(user_id,idempotency_key) do nothing returning id into v_expense;
  if v_expense is null then
    select id into v_expense from public.expenses where user_id=v_user and idempotency_key='purchase-simulation-'||v_item.id;
  end if;
  perform public.refresh_my_budget_month(date_trunc('month',(now() at time zone 'Asia/Kolkata')::date)::date);
  update public.purchase_simulations set status='purchased',updated_at=now() where id=v_item.id and status='considering';
  return jsonb_build_object('expense_id',v_expense,'simulation_id',v_item.id);
end $$;
revoke all on function public.apply_purchase_simulation_to_ledger(uuid) from public,anon;
grant execute on function public.apply_purchase_simulation_to_ledger(uuid) to authenticated;

revoke all on function public.approve_transaction_candidate(uuid) from public,anon;
grant execute on function public.approve_transaction_candidate(uuid) to authenticated;
revoke all on function public.reject_transaction_candidate(uuid) from public,anon;
grant execute on function public.reject_transaction_candidate(uuid) to authenticated;
revoke all on function public.record_income_entry(text,numeric,date) from public,anon;
grant execute on function public.record_income_entry(text,numeric,date) to authenticated;
revoke all on function public.pay_financial_commitment(uuid,date) from public,anon;
grant execute on function public.pay_financial_commitment(uuid,date) to authenticated;
revoke all on function public.record_split_payment(uuid,numeric,text) from public,anon;
grant execute on function public.record_split_payment(uuid,numeric,text) to authenticated;
revoke all on function public.create_split_expense(text,numeric,text,text,date,text,numeric,jsonb) from public,anon;
grant execute on function public.create_split_expense(text,numeric,text,text,date,text,numeric,jsonb) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('spendwise-documents','spendwise-documents',false,10485760,array['image/jpeg','image/png','application/pdf','text/csv'])
on conflict(id) do nothing;
drop policy if exists "SpendWise owner documents" on storage.objects;
create policy "SpendWise owner documents" on storage.objects for all to authenticated
  using (bucket_id='spendwise-documents' and (storage.foldername(name))[1]=auth.uid()::text)
  with check (bucket_id='spendwise-documents' and (storage.foldername(name))[1]=auth.uid()::text);
