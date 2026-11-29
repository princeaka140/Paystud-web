create table public.wallet_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  wallet_address text not null unique,
  created_at timestamptz not null default now()
);

alter table public.wallet_profiles enable row level security;
revoke all on public.wallet_profiles from anon, authenticated;
grant select on public.wallet_profiles to authenticated;
grant select on public.wallet_profiles to service_role;

create policy "Users can read their own wallet identity"
  on public.wallet_profiles for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.capture_web3_wallet_identity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_wallet text;
begin
  if new.provider not in ('web3', 'solana') then
    return new;
  end if;

  v_wallet := coalesce(
    case when new.provider_id ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then new.provider_id end,
    case when new.identity_data ->> 'sub' ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then new.identity_data ->> 'sub' end,
    case when new.identity_data ->> 'address' ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then new.identity_data ->> 'address' end
  );
  if v_wallet is not null then
    insert into public.wallet_profiles (user_id, wallet_address)
    values (new.user_id, v_wallet)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

revoke all on function public.capture_web3_wallet_identity() from public, anon, authenticated;
drop trigger if exists capture_web3_wallet_identity on auth.identities;
create trigger capture_web3_wallet_identity
  after insert or update of provider, provider_id, identity_data on auth.identities
  for each row execute function public.capture_web3_wallet_identity();

create table public.dm_threads (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('study_partner', 'tutor_session')),
  reference_id text not null,
  participant_a uuid not null references auth.users (id) on delete cascade,
  participant_b uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (kind, reference_id),
  check (participant_a <> participant_b)
);

alter table public.dm_threads enable row level security;
revoke all on public.dm_threads from anon, authenticated;
grant select on public.dm_threads to authenticated;
grant select, insert, update on public.dm_threads to service_role;

create table public.study_partner_requests (
  user_id uuid primary key references auth.users (id) on delete cascade,
  wallet_address text not null,
  display_name text not null,
  topic text not null check (char_length(topic) between 1 and 64),
  matched_user_id uuid references auth.users (id) on delete set null,
  thread_id uuid references public.dm_threads (id) on delete set null,
  created_at timestamptz not null default now(),
  check (matched_user_id is null or matched_user_id <> user_id)
);

alter table public.study_partner_requests enable row level security;
revoke all on public.study_partner_requests from anon, authenticated;
grant select on public.study_partner_requests to authenticated;

create policy "Users can see open requests and their own match"
  on public.study_partner_requests for select to authenticated
  using (
    matched_user_id is null
    or user_id = (select auth.uid())
    or matched_user_id = (select auth.uid())
  );

create table public.dm_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.dm_threads (id) on delete cascade,
  sender_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index dm_messages_thread_created_idx
  on public.dm_messages (thread_id, created_at);

alter table public.dm_messages enable row level security;
revoke all on public.dm_messages from anon, authenticated;
grant select, insert on public.dm_messages to authenticated;

create or replace function public.is_dm_participant(p_thread_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.dm_threads t
    where t.id = p_thread_id
      and (t.participant_a = (select auth.uid()) or t.participant_b = (select auth.uid()))
  );
$$;

revoke all on function public.is_dm_participant(uuid) from public, anon;
grant execute on function public.is_dm_participant(uuid) to authenticated;

create policy "Conversation participants can read messages"
  on public.dm_messages for select to authenticated
  using ((select public.is_dm_participant(thread_id)));

create policy "Participants can send messages as themselves"
  on public.dm_messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and (select public.is_dm_participant(thread_id))
  );

create policy "Participants can read their threads"
  on public.dm_threads for select to authenticated
  using (
    participant_a = (select auth.uid())
    or participant_b = (select auth.uid())
  );

create or replace function public.find_study_partner(p_topic text, p_display_name text)
returns table (
  status text,
  thread_id uuid,
  partner_user_id uuid,
  partner_wallet_address text,
  partner_display_name text,
  topic text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_wallet text;
  v_request public.study_partner_requests%rowtype;
  v_partner public.study_partner_requests%rowtype;
  v_thread_id uuid;
  v_topic text := btrim(p_topic);
  v_name text := left(btrim(coalesce(p_display_name, 'Student')), 32);
  v_reference text;
begin
  if v_user_id is null then
    raise exception 'Sign in with your Solana wallet first.';
  end if;
  if char_length(v_topic) not between 1 and 64 then
    raise exception 'Enter a subject or goal between 1 and 64 characters.';
  end if;

  select wp.wallet_address into v_wallet
  from public.wallet_profiles wp
  where wp.user_id = v_user_id;
  if v_wallet is null then
    raise exception 'Your verified Solana wallet identity is not available.';
  end if;

  insert into public.study_partner_requests (user_id, wallet_address, display_name, topic)
  values (v_user_id, v_wallet, v_name, v_topic)
  on conflict (user_id) do update
    set wallet_address = excluded.wallet_address,
        display_name = excluded.display_name,
        topic = excluded.topic,
        created_at = now()
    where public.study_partner_requests.matched_user_id is null;

  select * into v_request
  from public.study_partner_requests
  where user_id = v_user_id
  for update;

  if v_request.matched_user_id is not null then
    select * into v_partner
    from public.study_partner_requests
    where user_id = v_request.matched_user_id;
    return query select 'paired', v_request.thread_id, v_partner.user_id,
      v_partner.wallet_address, v_partner.display_name, v_request.topic;
    return;
  end if;

  select * into v_partner
  from public.study_partner_requests
  where user_id <> v_user_id
    and matched_user_id is null
    and lower(topic) = lower(v_topic)
  order by created_at
  limit 1
  for update skip locked;

  if not found then
    return query select 'waiting', null::uuid, null::uuid, null::text, null::text, v_topic;
    return;
  end if;

  v_reference := least(v_user_id, v_partner.user_id)::text || ':' || greatest(v_user_id, v_partner.user_id)::text;
  insert into public.dm_threads (kind, reference_id, participant_a, participant_b)
  values (
    'study_partner',
    v_reference,
    least(v_user_id, v_partner.user_id),
    greatest(v_user_id, v_partner.user_id)
  )
  on conflict (kind, reference_id) do update
    set reference_id = excluded.reference_id
  returning id into v_thread_id;

  update public.study_partner_requests
  set matched_user_id = v_partner.user_id, thread_id = v_thread_id
  where user_id = v_user_id;
  update public.study_partner_requests
  set matched_user_id = v_user_id, thread_id = v_thread_id
  where user_id = v_partner.user_id;

  return query select 'paired', v_thread_id, v_partner.user_id,
    v_partner.wallet_address, v_partner.display_name, v_topic;
end;
$$;

revoke all on function public.find_study_partner(text, text) from public, anon;
grant execute on function public.find_study_partner(text, text) to authenticated;

create or replace function public.cancel_study_partner_request()
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.study_partner_requests
  where user_id = (select auth.uid())
    and matched_user_id is null;
$$;

revoke all on function public.cancel_study_partner_request() from public, anon;
grant execute on function public.cancel_study_partner_request() to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'dm_messages'
  ) then
    alter publication supabase_realtime add table public.dm_messages;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'study_partner_requests'
  ) then
    alter publication supabase_realtime add table public.study_partner_requests;
  end if;
end;
$$;
