create table public.dm_message_requests (
  id uuid primary key default gen_random_uuid(),
  offer_address text not null,
  sender_user_id uuid not null references auth.users (id) on delete cascade,
  sender_wallet text not null,
  recipient_wallet text not null,
  initial_message text not null check (char_length(btrim(initial_message)) between 1 and 4000),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  thread_id uuid references public.dm_threads (id) on delete set null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (sender_wallet <> recipient_wallet)
);

create unique index dm_message_requests_one_pending_per_offer_idx
  on public.dm_message_requests (offer_address)
  where status = 'pending';

create index dm_message_requests_recipient_pending_idx
  on public.dm_message_requests (recipient_wallet, created_at desc)
  where status = 'pending';

alter table public.dm_message_requests enable row level security;
revoke all on public.dm_message_requests from anon, authenticated;
grant select, insert, update on public.dm_message_requests to service_role;

alter table public.dm_messages
  add column request_id uuid references public.dm_message_requests (id) on delete set null;

create unique index dm_messages_request_id_idx
  on public.dm_messages (request_id);

grant insert on public.dm_messages to service_role;

notify pgrst, 'reload schema';
