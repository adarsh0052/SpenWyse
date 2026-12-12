-- SpendWise cash-flow foundations: confirmed commitments and isolated scenarios.
-- Existing expenses and monthly budget tables remain the financial source of truth.

alter table public.expenses
  add column if not exists source text not null default 'manual'
    check (source in ('manual', 'csv', 'pdf', 'receipt', 'notification', 'sms')),
  add column if not exists confidence numeric(5,4)
    check (confidence is null or (confidence >= 0 and confidence <= 1)),
  add column if not exists original_reference text,
  add column if not exists idempotency_key text;

create unique index if not exists expenses_user_idempotency_key
  on public.expenses(user_id, idempotency_key) where idempotency_key is not null;

create table if not exists public.financial_commitments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 120),
  amount numeric(12,2) not null check (amount > 0),
  category text not null default 'Bills',
  due_date date not null,
  recurrence text not null default 'once' check (recurrence in ('once','weekly','monthly','yearly')),
  status text not null default 'active' check (status in ('active','paid','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists financial_commitments_user_due
  on public.financial_commitments(user_id, due_date) where status = 'active';

create table if not exists public.purchase_simulations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 120),
  amount numeric(12,2) not null check (amount > 0),
  planned_for date not null default current_date,
  note text,
  result_snapshot jsonb not null default '{}'::jsonb,
  status text not null default 'considering' check (status in ('considering','purchased','dismissed')),
  remind_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists purchase_simulations_user_created
  on public.purchase_simulations(user_id, created_at desc);

alter table public.financial_commitments enable row level security;
alter table public.purchase_simulations enable row level security;

drop policy if exists "Users manage their financial commitments" on public.financial_commitments;
create policy "Users manage their financial commitments" on public.financial_commitments
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage their purchase simulations" on public.purchase_simulations;
create policy "Users manage their purchase simulations" on public.purchase_simulations
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update, delete on public.financial_commitments, public.purchase_simulations to authenticated;
revoke all on public.financial_commitments, public.purchase_simulations from anon;
