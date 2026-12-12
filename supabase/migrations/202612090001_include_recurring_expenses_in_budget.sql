-- A recurring flag classifies a logged transaction; it does not make the
-- transaction free or exclude it from the user's monthly budget.
-- Rebuild the ledger with all expenses included in daily spend and pool math.
create or replace function public.refresh_my_budget_month(
  p_month_start date default date_trunc('month', (now() at time zone 'Asia/Kolkata')::date)::date
)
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

    -- Include every realized transaction, whether it is tagged recurring or not.
    select coalesce(sum(amount), 0) into v_spent
    from public.expenses
    where user_id = v_user_id and expense_day = v_day;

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
