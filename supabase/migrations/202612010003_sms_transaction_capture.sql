-- Allow filtered incoming bank SMS to use the existing transaction review queue.
-- SMS content is parsed on-device; the database receives only extracted fields.

alter table public.transaction_import_batches
  drop constraint if exists transaction_import_batches_source_check;
alter table public.transaction_import_batches
  add constraint transaction_import_batches_source_check
  check (source in ('csv','pdf','receipt','notification','sms'));

alter table public.transaction_candidates
  drop constraint if exists transaction_candidates_source_check;
alter table public.transaction_candidates
  add constraint transaction_candidates_source_check
  check (source in ('csv','pdf','receipt','notification','sms'));

create table if not exists public.sms_transaction_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  sms_key text not null,
  candidate_id uuid references public.transaction_candidates(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, sms_key)
);
alter table public.sms_transaction_events enable row level security;
revoke all on public.sms_transaction_events from anon, authenticated;

create or replace function public.stage_sms_transaction(
  p_key text,
  p_merchant text,
  p_amount numeric,
  p_direction text,
  p_occurred_on date,
  p_category text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_candidate uuid;
  v_batch uuid;
  v_day date := coalesce(p_occurred_on, (now() at time zone 'Asia/Kolkata')::date);
  v_merchant text := coalesce(nullif(trim(p_merchant), ''), 'Bank transaction');
  v_duplicate boolean;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if length(coalesce(p_key, '')) < 1 or length(p_key) > 170 then raise exception 'Invalid SMS event key'; end if;
  if p_amount is null or p_amount <= 0 or p_direction is null or p_direction not in ('expense','income') then raise exception 'Invalid SMS transaction'; end if;

  select candidate_id into v_candidate
  from public.sms_transaction_events
  where user_id = v_user and sms_key = p_key;
  if found then return v_candidate; end if;

  insert into public.sms_transaction_events(user_id, sms_key)
  values(v_user, p_key)
  on conflict do nothing;
  if not found then
    select candidate_id into v_candidate from public.sms_transaction_events
    where user_id = v_user and sms_key = p_key;
    return v_candidate;
  end if;

  -- The same payment can arrive as both an app notification and a bank SMS.
  -- Flag matching amount/date entries for review rather than silently discarding them.
  select exists (
    select 1 from public.transaction_candidates c
    where c.user_id = v_user and c.status = 'pending'
      and c.occurred_on = v_day and c.amount = p_amount
  ) or exists (
    select 1 from public.expenses e
    where e.user_id = v_user
      and (coalesce(e.expense_day, e.expense_date::date) = v_day)
      and e.amount = p_amount
  ) into v_duplicate;

  insert into public.transaction_import_batches(user_id, file_name, source, row_count, status)
  values(v_user, 'Bank SMS transaction', 'sms', 1, 'review')
  returning id into v_batch;

  insert into public.transaction_candidates(
    user_id, batch_id, source, merchant, description, category, amount,
    direction, occurred_on, confidence, original_reference, idempotency_key,
    status, possible_duplicate
  ) values (
    v_user, v_batch, 'sms', left(v_merchant, 120), 'Bank SMS transaction',
    coalesce(nullif(trim(p_category), ''), 'Others'), p_amount,
    p_direction, v_day, 0.78, 'Parsed on device from incoming bank SMS',
    'sms-' || p_key, 'pending', v_duplicate
  ) returning id into v_candidate;

  update public.sms_transaction_events
  set candidate_id = v_candidate
  where user_id = v_user and sms_key = p_key;
  return v_candidate;
end;
$$;

revoke all on function public.stage_sms_transaction(text,text,numeric,text,date,text) from public, anon;
grant execute on function public.stage_sms_transaction(text,text,numeric,text,date,text) to authenticated;

-- Keep the same review warning if the payment-app notice arrives before the SMS.
create or replace function public.stage_payment_notification(
  p_key text,
  p_title text,
  p_description text,
  p_merchant text,
  p_amount numeric,
  p_direction text,
  p_occurred_on date,
  p_category text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_candidate uuid;
  v_batch uuid;
  v_day date := coalesce(p_occurred_on, (now() at time zone 'Asia/Kolkata')::date);
  v_merchant text := coalesce(nullif(trim(p_merchant), ''), 'UPI payment');
  v_duplicate boolean;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if length(coalesce(p_key, '')) < 1 or length(p_key) > 180 then raise exception 'Invalid payment notification key'; end if;
  if p_amount is null or p_amount <= 0 or p_direction is null or p_direction not in ('expense','income') then raise exception 'Invalid payment notification'; end if;

  select candidate_id into v_candidate
  from public.payment_notification_events
  where user_id = v_user and notification_key = p_key;
  if found then return v_candidate; end if;

  insert into public.payment_notification_events(user_id, notification_key)
  values(v_user, p_key)
  on conflict do nothing;
  if not found then
    select candidate_id into v_candidate from public.payment_notification_events
    where user_id = v_user and notification_key = p_key;
    return v_candidate;
  end if;

  select exists (
    select 1 from public.transaction_candidates c
    where c.user_id = v_user and c.status = 'pending'
      and c.occurred_on = v_day and c.amount = p_amount
  ) or exists (
    select 1 from public.expenses e
    where e.user_id = v_user
      and coalesce(e.expense_day, e.expense_date::date) = v_day
      and e.amount = p_amount
  ) into v_duplicate;

  insert into public.transaction_import_batches(user_id, file_name, source, row_count, status)
  values(v_user, 'Payment notification', 'notification', 1, 'review')
  returning id into v_batch;

  insert into public.transaction_candidates(
    user_id, batch_id, source, merchant, description, category, amount,
    direction, occurred_on, confidence, original_reference, idempotency_key,
    status, possible_duplicate
  ) values (
    v_user, v_batch, 'notification', left(v_merchant, 120),
    left(coalesce(nullif(trim(p_description), ''), nullif(trim(p_title), ''), 'Payment app transaction'), 250),
    coalesce(nullif(trim(p_category), ''), 'Others'), p_amount, p_direction,
    v_day, 0.68, left(coalesce(p_title, ''), 240), 'notification-' || p_key,
    'pending', v_duplicate
  ) returning id into v_candidate;

  update public.payment_notification_events
  set candidate_id = v_candidate
  where user_id = v_user and notification_key = p_key;
  return v_candidate;
end;
$$;

revoke all on function public.stage_payment_notification(text,text,text,text,numeric,text,date,text) from public, anon;
grant execute on function public.stage_payment_notification(text,text,text,text,numeric,text,date,text) to authenticated;
