create table public.study_ai_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  wallet text not null,
  treasury text not null check (treasury <> wallet),
  kind text not null check (kind in ('flashcards', 'simulation')),
  title text not null,
  prompt text,
  quote jsonb not null check ((quote ->> 'amountMicros')::bigint > 0),
  status text not null default 'quoted' check (status in ('quoted','submitted','unconfirmed','running','complete','failed','review')),
  signature text unique,
  signed_payment text,
  blockhash text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  started_at timestamptz,
  result jsonb,
  usage jsonb,
  message text,
  check (status = 'quoted' or signature is not null),
  check (status <> 'complete' or result is not null)
);
create index study_ai_orders_owner on public.study_ai_orders (user_id, wallet, kind, created_at desc);
alter table public.study_ai_orders enable row level security;
revoke all on public.study_ai_orders from public, anon, authenticated;
grant select, insert, update on public.study_ai_orders to service_role;
