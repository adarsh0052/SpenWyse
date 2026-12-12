-- Remove the SMS transaction capture feature while preserving budget data.
-- Safe to run whether the previous SMS migration was applied or not.

drop function if exists public.approve_sms_candidate(uuid, date);
drop function if exists public.reject_sms_candidate(uuid);
drop function if exists public.stage_sms_candidate(text, text, numeric, text, text, timestamptz, text, numeric);
drop function if exists public.log_budget_expense(text, text, numeric, date, boolean, text, text, uuid);

alter table public.expenses
  drop column if exists sms_candidate_id,
  drop column if exists source,
  drop column if exists merchant;

alter table public.profiles
  drop column if exists sms_capture_enabled,
  drop column if exists sms_sender_ids;

drop table if exists public.pending_sms_transactions;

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

revoke all on function public.log_budget_expense(text, text, numeric, date, boolean) from public, anon;
grant execute on function public.log_budget_expense(text, text, numeric, date, boolean) to authenticated;
