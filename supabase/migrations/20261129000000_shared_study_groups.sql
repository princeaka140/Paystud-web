create table if not exists public.study_groups (
  id text primary key check (char_length(id) between 1 and 96),
  name text not null check (char_length(btrim(name)) between 1 and 48),
  topic text not null check (char_length(btrim(topic)) between 1 and 64),
  owner_wallet text not null check (char_length(owner_wallet) between 1 and 64),
  owner_name text not null check (char_length(btrim(owner_name)) between 1 and 64),
  created_at timestamptz not null default now()
);

create table if not exists public.study_group_members (
  group_id text not null references public.study_groups(id) on delete cascade,
  wallet_address text not null check (char_length(wallet_address) between 1 and 64),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 64),
  joined_at timestamptz not null default now(),
  primary key (group_id, wallet_address)
);

create table if not exists public.study_group_messages (
  id text primary key default gen_random_uuid()::text,
  group_id text not null references public.study_groups(id) on delete cascade,
  owner_wallet text not null check (char_length(owner_wallet) between 1 and 64),
  owner_name text not null check (char_length(btrim(owner_name)) between 1 and 64),
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);

create index if not exists study_group_messages_group_created_idx
  on public.study_group_messages (group_id, created_at desc, id desc);

alter table public.study_groups enable row level security;
alter table public.study_group_members enable row level security;
alter table public.study_group_messages enable row level security;

revoke all on public.study_groups, public.study_group_members, public.study_group_messages from anon, authenticated;
grant select on public.study_groups to anon, authenticated;
grant insert on public.study_groups to authenticated;
grant select on public.study_group_members, public.study_group_messages to anon, authenticated;
grant insert, delete on public.study_group_members to authenticated;
grant insert on public.study_group_messages to authenticated;

drop policy if exists "Anyone can discover study groups" on public.study_groups;
create policy "Anyone can discover study groups"
  on public.study_groups for select to anon, authenticated
  using (true);

drop policy if exists "Verified wallets can create public study groups" on public.study_groups;
create policy "Verified wallets can create public study groups"
  on public.study_groups for insert to authenticated
  with check (
    exists (
      select 1
      from public.wallet_profiles wp
      where wp.user_id = (select auth.uid())
        and wp.wallet_address = study_groups.owner_wallet
    )
  );

drop policy if exists "Anyone can read study group memberships" on public.study_group_members;
create policy "Anyone can read study group memberships"
  on public.study_group_members for select to anon, authenticated
  using (true);

drop policy if exists "Verified wallets can join a study group" on public.study_group_members;
create policy "Verified wallets can join a study group"
  on public.study_group_members for insert to authenticated
  with check (
    exists (
      select 1
      from public.wallet_profiles wp
      where wp.user_id = (select auth.uid())
        and wp.wallet_address = study_group_members.wallet_address
    )
  );

drop policy if exists "Verified members can leave a study group" on public.study_group_members;
create policy "Verified members can leave a study group"
  on public.study_group_members for delete to authenticated
  using (
    exists (
      select 1
      from public.wallet_profiles wp
      where wp.user_id = (select auth.uid())
        and wp.wallet_address = study_group_members.wallet_address
    )
  );

drop policy if exists "Anyone can read public study group messages" on public.study_group_messages;
create policy "Anyone can read public study group messages"
  on public.study_group_messages for select to anon, authenticated
  using (true);

drop policy if exists "Only group members can send messages" on public.study_group_messages;
create policy "Only group members can send messages"
  on public.study_group_messages for insert to authenticated
  with check (
    exists (
      select 1
      from public.wallet_profiles wp
      where wp.user_id = (select auth.uid())
        and wp.wallet_address = study_group_messages.owner_wallet
    )
    and exists (
      select 1
      from public.study_group_members m
      where m.group_id = study_group_messages.group_id
        and m.wallet_address = study_group_messages.owner_wallet
    )
  );

create or replace function public.create_study_group(
  p_id text,
  p_name text,
  p_topic text,
  p_owner_wallet text,
  p_owner_name text
)
returns text
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 48
    or char_length(btrim(coalesce(p_topic, ''))) not between 1 and 64
    or char_length(btrim(coalesce(p_owner_wallet, ''))) not between 1 and 64
    or char_length(btrim(coalesce(p_owner_name, ''))) not between 1 and 64 then
    raise exception 'Enter a group name, study focus, connected wallet, and display name within the allowed lengths.';
  end if;

  insert into public.study_groups (id, name, topic, owner_wallet, owner_name)
  values (p_id, btrim(p_name), btrim(p_topic), btrim(p_owner_wallet), btrim(p_owner_name));

  insert into public.study_group_members (group_id, wallet_address, display_name)
  values (p_id, btrim(p_owner_wallet), btrim(p_owner_name));

  return p_id;
end;
$$;

revoke all on function public.create_study_group(text, text, text, text, text) from public, anon;
grant execute on function public.create_study_group(text, text, text, text, text) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'study_groups'
  ) then
    alter publication supabase_realtime add table public.study_groups;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'study_group_members'
  ) then
    alter publication supabase_realtime add table public.study_group_members;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'study_group_messages'
  ) then
    alter publication supabase_realtime add table public.study_group_messages;
  end if;
end;
$$;
