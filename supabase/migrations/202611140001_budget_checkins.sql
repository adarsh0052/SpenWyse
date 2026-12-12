-- SpenWyse's daily budget ledger. This is additive: existing profile, expense,
-- allocation, and snapshot rows remain intact.

create table if not exists public.budget_months (
  user_id uuid not null references auth.users(id) on delete cascade,
  month_start date not null,
  opening_spend numeric(12,2) not null default 0 check (opening_spend >= 0),
  opening_pool numeric(12,2) not null default 0 check (opening_pool >= 0),
  pool_remaining numeric(12,2) not null default 0 check (pool_remaining >= 0),
  saved_total numeric(12,2) not null default 0 check (saved_total >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, month_start),
  check (extract(day from month_start) = 1)
);

create table if not exists public.budget_adjustments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  month_start date not null,
  effective_on date not null,
  amount numeric(12,2) not null,
  reason text not null check (reason in ('income_change', 'locker_change')),
  created_at timestamptz not null default now(),
  foreign key (user_id, month_start)
    references public.budget_months(user_id, month_start) on delete cascade
);

alter table public.budget_months
  add column if not exists opening_spend numeric(12,2) not null default 0 check (opening_spend >= 0);

create table if not exists public.daily_budget_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  month_start date not null,
  day_date date not null,
  opening_pool numeric(12,2) not null default 0,
  daily_limit numeric(12,2) not null default 0,
  flexible_spent numeric(12,2) not null default 0,
  saved_amount numeric(12,2) not null default 0,
  rollover_amount numeric(12,2) not null default 0,
  closing_pool numeric(12,2) not null default 0,
  status text not null default 'no_spend'
    check (status in ('future', 'no_spend', 'on_track', 'over_limit')),
  updated_at timestamptz not null default now(),
  primary key (user_id, day_date),
  foreign key (user_id, month_start)
    references public.budget_months(user_id, month_start) on delete cascade,
  check (day_date >= month_start and day_date < (month_start + interval '1 month')::date)
);

create table if not exists public.daily_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  checkin_date date not null,
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'missed')),
  choice text check (choice in ('rollover', 'save', 'split')),
  reported_spend numeric(12,2) not null default 0 check (reported_spend >= 0),
  saved_amount numeric(12,2) not null default 0 check (saved_amount >= 0),
  rolled_amount numeric(12,2) not null default 0 check (rolled_amount >= 0),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, checkin_date)
);

alter table public.expenses
  add column if not exists expense_day date;

alter table public.profiles
  add column if not exists checkin_enabled boolean not null default false,
  add column if not exists checkin_local_time time not null default '21:00',
  add column if not exists checkin_timezone text not null default 'Asia/Kolkata';

update public.expenses e set expense_day = coalesce(
  (coalesce(e.expense_date, e.created_at, now()) at time zone coalesce(
    (select p.checkin_timezone from public.profiles p where p.id = e.user_id), 'Asia/Kolkata'
  ))::date,
  current_date
) where e.expense_day is null;

alter table public.expenses alter column expense_day set not null;

create or replace function public.set_expense_day()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_timezone text;
begin
  if new.expense_date is null then new.expense_date := coalesce(new.created_at, now()); end if;
  select coalesce(checkin_timezone, 'Asia/Kolkata') into v_timezone
  from public.profiles where id = new.user_id;
  new.expense_day := (new.expense_date at time zone coalesce(v_timezone, 'Asia/Kolkata'))::date;
  return new;
end;
$$;

drop trigger if exists expenses_set_expense_day on public.expenses;
create trigger expenses_set_expense_day
before insert or update of expense_date, user_id, expense_day on public.expenses
for each row execute function public.set_expense_day();

create index if not exists daily_budget_days_user_month_idx
  on public.daily_budget_days(user_id, month_start, day_date);
create index if not exists expenses_user_expense_date_idx
  on public.expenses(user_id, expense_date);
create index if not exists expenses_user_expense_day_idx
  on public.expenses(user_id, expense_day);
alter table public.budget_months enable row level security;
alter table public.budget_adjustments enable row level security;
alter table public.daily_budget_days enable row level security;
alter table public.daily_checkins enable row level security;

drop policy if exists "Users manage their budget months" on public.budget_months;
drop policy if exists "Users read their budget months" on public.budget_months;
create policy "Users read their budget months" on public.budget_months
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists "Users manage their budget adjustments" on public.budget_adjustments;
drop policy if exists "Users read their budget adjustments" on public.budget_adjustments;
create policy "Users read their budget adjustments" on public.budget_adjustments
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists "Users manage their daily budget days" on public.daily_budget_days;
drop policy if exists "Users read their daily budget days" on public.daily_budget_days;
create policy "Users read their daily budget days" on public.daily_budget_days
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists "Users manage their daily checkins" on public.daily_checkins;
drop policy if exists "Users read their daily checkins" on public.daily_checkins;
create policy "Users read their daily checkins" on public.daily_checkins
  for select to authenticated using (auth.uid() = user_id);
grant select on public.budget_months, public.budget_adjustments, public.daily_budget_days,
  public.daily_checkins to authenticated;
revoke all on public.budget_months, public.budget_adjustments, public.daily_budget_days,
  public.daily_checkins from anon;

create or replace function public.refresh_my_budget_month(p_month_start date default date_trunc('month', (now() at time zone 'Asia/Kolkata')::date)::date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_month date := date_trunc('month', p_month_start)::date;
  v_month_end date;
  v_income numeric(12,2);
  v_locked numeric(12,2);
  v_profile_spent numeric(12,2);
  v_expense_total numeric(12,2);
  v_opening_spend numeric(12,2);
  v_today date;
  v_timezone text;
  v_pool numeric(12,2);
  v_opening numeric(12,2);
  v_limit numeric(12,2);
  v_spent numeric(12,2);
  v_saved numeric(12,2);
  v_days integer;
  v_day date;
  v_saved_total numeric(12,2) := 0;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  select coalesce(monthly_income, 0), coalesce(current_month_spent, 0), coalesce(checkin_timezone, 'Asia/Kolkata')
    into v_income, v_profile_spent, v_timezone
  from public.profiles where id = v_user_id;
  if not found then raise exception 'Profile not found'; end if;
  v_today := (now() at time zone v_timezone)::date;
  if v_month > date_trunc('month', v_today)::date then raise exception 'Future month is not supported'; end if;

  select coalesce(sum(amount), 0) into v_locked
  from public.allocations where user_id = v_user_id;

  select coalesce(sum(amount), 0) into v_expense_total
  from public.expenses
  where user_id = v_user_id
    and expense_day >= v_month
    and expense_day < (v_month + interval '1 month')::date;
  v_opening_spend := greatest(v_profile_spent - v_expense_total, 0);

  insert into public.budget_months(user_id, month_start, opening_spend, opening_pool, pool_remaining)
  values (v_user_id, v_month, v_opening_spend,
    greatest(v_income - v_locked - v_opening_spend, 0),
    greatest(v_income - v_locked - v_opening_spend, 0))
  on conflict (user_id, month_start) do nothing;

  select opening_pool into v_pool from public.budget_months
  where user_id = v_user_id and month_start = v_month for update;
  v_month_end := (v_month + interval '1 month - 1 day')::date;
  v_days := extract(day from v_month_end)::integer;

  for v_day in select generate_series(v_month, v_month_end, interval '1 day')::date loop
    select coalesce(sum(amount), 0) into v_income
    from public.budget_adjustments
    where user_id = v_user_id and month_start = v_month and effective_on = v_day;
    v_opening := greatest(v_pool + v_income, 0);
    v_limit := case when v_days > 0 then floor(v_opening / v_days) else 0 end;

    select coalesce(sum(amount), 0) into v_spent
    from public.expenses
    where user_id = v_user_id
      and expense_day = v_day
      and coalesce(is_recurring, false) = false;

    select coalesce(saved_amount, 0) into v_saved
    from public.daily_checkins
    where user_id = v_user_id and checkin_date = v_day and status = 'completed';
    v_saved := coalesce(v_saved, 0);
    v_pool := greatest(v_opening - v_spent - v_saved, 0);
    v_saved_total := v_saved_total + v_saved;

    insert into public.daily_budget_days(
      user_id, month_start, day_date, opening_pool, daily_limit,
      flexible_spent, saved_amount, rollover_amount, closing_pool, status, updated_at
    ) values (
      v_user_id, v_month, v_day, v_opening, v_limit, v_spent, v_saved,
      greatest(v_limit - v_spent - v_saved, 0), v_pool,
      case
        when v_day > v_today then 'future'
        when v_spent = 0 then 'no_spend'
        when v_spent <= v_limit then 'on_track'
        else 'over_limit'
      end,
      now()
    ) on conflict (user_id, day_date) do update set
      opening_pool = excluded.opening_pool,
      daily_limit = excluded.daily_limit,
      flexible_spent = excluded.flexible_spent,
      saved_amount = excluded.saved_amount,
      rollover_amount = excluded.rollover_amount,
      closing_pool = excluded.closing_pool,
      status = excluded.status,
      updated_at = now();
    v_days := v_days - 1;
  end loop;

  update public.budget_months set
    pool_remaining = v_pool,
    saved_total = v_saved_total,
    updated_at = now()
  where user_id = v_user_id and month_start = v_month;

  if v_month = date_trunc('month', v_today)::date then
    update public.profiles set current_month_spent = (
      select opening_spend + coalesce((
        select sum(amount) from public.expenses
        where user_id = v_user_id
          and expense_day >= v_month
          and expense_day < (v_month + interval '1 month')::date
      ), 0)
      from public.budget_months where user_id = v_user_id and month_start = v_month
    ) where id = v_user_id;
  end if;

  return jsonb_build_object('month_start', v_month, 'pool_remaining', v_pool, 'saved_total', v_saved_total);
end;
$$;

create or replace function public.log_budget_expense(
  p_expense text,
  p_category text,
  p_amount numeric,
  p_expense_date date default current_date,
  p_is_recurring boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_id uuid;
  v_month date := date_trunc('month', p_expense_date)::date;
  v_budget jsonb;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Expense amount must be greater than zero'; end if;
  insert into public.expenses(user_id, expense, category, amount, expense_date, is_recurring)
  values (v_user_id, coalesce(nullif(trim(p_expense), ''), p_category), p_category, p_amount,
    p_expense_date::timestamptz, coalesce(p_is_recurring, false))
  returning id into v_id;
  v_budget := public.refresh_my_budget_month(v_month);
  return jsonb_build_object('expense_id', v_id, 'budget', v_budget);
end;
$$;

create or replace function public.update_budget_expense(
  p_expense_id uuid,
  p_expense text,
  p_category text,
  p_amount numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_expense_day date;
  v_timezone text;
  v_today date;
  v_month date;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Expense amount must be greater than zero'; end if;
  select coalesce(checkin_timezone, 'Asia/Kolkata') into v_timezone from public.profiles where id = v_user_id;
  v_today := (now() at time zone coalesce(v_timezone, 'Asia/Kolkata'))::date;
  v_month := date_trunc('month', v_today)::date;
  select expense_day into v_expense_day from public.expenses where id = p_expense_id and user_id = v_user_id for update;
  if not found or v_expense_day < v_month or v_expense_day >= (v_month + interval '1 month')::date then
    raise exception 'Only this month’s expenses can be edited';
  end if;
  update public.expenses set
    expense = coalesce(nullif(trim(p_expense), ''), p_category),
    category = p_category,
    amount = p_amount
  where id = p_expense_id and user_id = v_user_id;
  return jsonb_build_object('expense_id', p_expense_id, 'budget', public.refresh_my_budget_month(v_month));
end;
$$;

create or replace function public.delete_budget_expense(p_expense_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_expense_day date;
  v_timezone text;
  v_today date;
  v_month date;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  select coalesce(checkin_timezone, 'Asia/Kolkata') into v_timezone from public.profiles where id = v_user_id;
  v_today := (now() at time zone coalesce(v_timezone, 'Asia/Kolkata'))::date;
  v_month := date_trunc('month', v_today)::date;
  select expense_day into v_expense_day from public.expenses where id = p_expense_id and user_id = v_user_id for update;
  if not found or v_expense_day < v_month or v_expense_day >= (v_month + interval '1 month')::date then
    raise exception 'Only this month’s expenses can be deleted';
  end if;
  delete from public.expenses where id = p_expense_id and user_id = v_user_id;
  return jsonb_build_object('expense_id', p_expense_id, 'budget', public.refresh_my_budget_month(v_month));
end;
$$;

create or replace function public.complete_daily_checkin(
  p_checkin_date date,
  p_choice text,
  p_saved_amount numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_month date := date_trunc('month', p_checkin_date)::date;
  v_timezone text;
  v_day public.daily_budget_days%rowtype;
  v_unspent numeric(12,2);
  v_saved numeric(12,2);
  v_roll numeric(12,2);
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  select coalesce(checkin_timezone, 'Asia/Kolkata') into v_timezone
  from public.profiles where id = v_user_id;
  if p_checkin_date <> (now() at time zone v_timezone)::date then raise exception 'Check-ins can only settle today'; end if;
  if p_choice not in ('rollover', 'save', 'split') then raise exception 'Invalid check-in choice'; end if;
  perform public.refresh_my_budget_month(v_month);
  select * into v_day from public.daily_budget_days where user_id = v_user_id and day_date = p_checkin_date for update;
  v_unspent := greatest(v_day.daily_limit - v_day.flexible_spent, 0);
  v_saved := greatest(coalesce(p_saved_amount, 0), 0);
  if v_saved > v_unspent then raise exception 'Saved amount exceeds today’s unspent limit'; end if;
  if p_choice = 'rollover' and v_saved <> 0 then raise exception 'Rollover choice cannot save money'; end if;
  if p_choice = 'save' and v_saved <> v_unspent then raise exception 'Save choice must save all unspent limit'; end if;
  if p_choice = 'split' and (v_saved = 0 or v_saved >= v_unspent) then raise exception 'Split must divide the unspent limit'; end if;
  v_roll := v_unspent - v_saved;

  insert into public.daily_checkins(user_id, checkin_date, status, choice, reported_spend, saved_amount, rolled_amount, completed_at, updated_at)
  values (v_user_id, p_checkin_date, 'completed', p_choice, v_day.flexible_spent, v_saved, v_roll, now(), now())
  on conflict (user_id, checkin_date) do update set
    status = excluded.status, choice = excluded.choice, reported_spend = excluded.reported_spend,
    saved_amount = excluded.saved_amount, rolled_amount = excluded.rolled_amount,
    completed_at = now(), updated_at = now();

  return public.refresh_my_budget_month(v_month);
end;
$$;

create or replace function public.record_income_budget_adjustment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date;
  v_month date;
  v_delta numeric(12,2);
begin
  v_today := (now() at time zone coalesce(new.checkin_timezone, 'Asia/Kolkata'))::date;
  v_month := date_trunc('month', v_today)::date;
  v_delta := coalesce(new.monthly_income, 0) - coalesce(old.monthly_income, 0);
  if v_delta <> 0 and exists (
    select 1 from public.budget_months where user_id = new.id and month_start = v_month
  ) then
    insert into public.budget_adjustments(user_id, month_start, effective_on, amount, reason)
    values (new.id, v_month, v_today, v_delta, 'income_change');
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_income_budget_adjustment on public.profiles;
create trigger profiles_income_budget_adjustment
after update of monthly_income on public.profiles
for each row when (old.monthly_income is distinct from new.monthly_income)
execute function public.record_income_budget_adjustment();

create or replace function public.record_locker_budget_adjustment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_delta numeric(12,2);
  v_today date;
  v_timezone text;
  v_month date;
begin
  if tg_op = 'INSERT' then
    v_user_id := new.user_id;
    v_delta := -coalesce(new.amount, 0);
  elsif tg_op = 'DELETE' then
    v_user_id := old.user_id;
    v_delta := coalesce(old.amount, 0);
  else
    v_user_id := new.user_id;
    v_delta := coalesce(old.amount, 0) - coalesce(new.amount, 0);
  end if;

  select coalesce(checkin_timezone, 'Asia/Kolkata') into v_timezone
  from public.profiles where id = v_user_id;
  v_today := (now() at time zone coalesce(v_timezone, 'Asia/Kolkata'))::date;
  v_month := date_trunc('month', v_today)::date;

  if v_delta <> 0 and exists (
    select 1 from public.budget_months where user_id = v_user_id and month_start = v_month
  ) then
    insert into public.budget_adjustments(user_id, month_start, effective_on, amount, reason)
    values (v_user_id, v_month, v_today, v_delta, 'locker_change');
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists allocations_budget_adjustment_insert on public.allocations;
create trigger allocations_budget_adjustment_insert after insert on public.allocations
for each row execute function public.record_locker_budget_adjustment();
drop trigger if exists allocations_budget_adjustment_update on public.allocations;
create trigger allocations_budget_adjustment_update after update of amount on public.allocations
for each row when (old.amount is distinct from new.amount)
execute function public.record_locker_budget_adjustment();
drop trigger if exists allocations_budget_adjustment_delete on public.allocations;
create trigger allocations_budget_adjustment_delete after delete on public.allocations
for each row execute function public.record_locker_budget_adjustment();

revoke all on function public.refresh_my_budget_month(date) from public, anon;
grant execute on function public.refresh_my_budget_month(date) to authenticated;
revoke all on function public.log_budget_expense(text, text, numeric, date, boolean) from public, anon;
grant execute on function public.log_budget_expense(text, text, numeric, date, boolean) to authenticated;
revoke all on function public.update_budget_expense(uuid, text, text, numeric) from public, anon;
grant execute on function public.update_budget_expense(uuid, text, text, numeric) to authenticated;
revoke all on function public.delete_budget_expense(uuid) from public, anon;
grant execute on function public.delete_budget_expense(uuid) to authenticated;
revoke all on function public.complete_daily_checkin(date, text, numeric) from public, anon;
grant execute on function public.complete_daily_checkin(date, text, numeric) to authenticated;
