create function public.community_wallet()
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare wallet text;
begin
  select wallet_address into wallet from public.wallet_profiles where user_id = auth.uid();
  if wallet is null then raise exception 'Verify your connected wallet first.'; end if;
  return wallet;
end;
$$;
revoke all on function public.community_wallet() from public, anon;
grant execute on function public.community_wallet() to authenticated;

create table public.academic_bounties (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references auth.users(id),
  sponsor_wallet text not null,
  sponsor_name text not null check (char_length(btrim(sponsor_name)) between 1 and 64),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text not null check (char_length(btrim(description)) between 1 and 2000),
  achievement text not null check (achievement in ('taught_100', 'first_class', 'custom')),
  requirement text not null check (char_length(btrim(requirement)) between 1 and 1200),
  amount_micros bigint not null check (amount_micros between 1 and 1000000000000),
  mint text not null,
  decimals integer not null check (decimals between 0 and 18),
  symbol text not null check (char_length(symbol) between 1 and 16),
  status text not null default 'open' check (status in ('open', 'awarded', 'paid', 'closed')),
  created_at timestamptz not null default now()
);
create index academic_bounties_created on public.academic_bounties(created_at desc, id desc);
create table public.academic_bounty_claims (
  id uuid primary key default gen_random_uuid(),
  bounty_id uuid not null references public.academic_bounties(id),
  claimant_id uuid not null references auth.users(id),
  claimant_wallet text not null,
  claimant_name text not null check (char_length(btrim(claimant_name)) between 1 and 64),
  evidence text not null check (char_length(btrim(evidence)) between 1 and 3000),
  evidence_url text not null default '' check (evidence_url = '' or (evidence_url ~ '^https?://' and char_length(evidence_url) <= 2000)),
  verified_students integer check (verified_students >= 0),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'paying', 'paid')),
  review_note text not null default '' check (char_length(review_note) <= 1200),
  signature text unique,
  signed_payment text,
  blockhash text,
  created_at timestamptz not null default now(),
  unique(bounty_id, claimant_id)
);
create unique index academic_bounty_one_award on public.academic_bounty_claims(bounty_id) where status in ('approved', 'paying', 'paid');
create index academic_claims_claimant on public.academic_bounty_claims(claimant_id);
alter table public.academic_bounties enable row level security;
alter table public.academic_bounty_claims enable row level security;
revoke all on public.academic_bounties, public.academic_bounty_claims from anon, authenticated;
grant select on public.academic_bounties to anon, authenticated;
grant select(id, bounty_id, claimant_id, claimant_wallet, claimant_name, evidence, evidence_url, verified_students, status, review_note, signature, created_at) on public.academic_bounty_claims to authenticated;
grant all on public.academic_bounties, public.academic_bounty_claims to service_role;
create policy "Discover academic rewards" on public.academic_bounties for select using (true);
create policy "Read your academic applications" on public.academic_bounty_claims for select to authenticated using (
  claimant_id = (select auth.uid()) or exists (select 1 from public.academic_bounties bounty where bounty.id = bounty_id and bounty.sponsor_id = (select auth.uid()))
);

create function public.submit_academic_claim(p_actor uuid, p_bounty uuid, p_name text, p_evidence text, p_url text, p_students integer)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare bounty public.academic_bounties; wallet text; claim_id uuid;
begin
  select * into bounty from public.academic_bounties where id = p_bounty for update;
  if not found or bounty.status <> 'open' then raise exception 'This bounty is no longer open.'; end if;
  if bounty.sponsor_id = p_actor then raise exception 'Sponsors cannot claim their own reward.'; end if;
  select wallet_address into wallet from public.wallet_profiles where user_id = p_actor;
  if wallet is null then raise exception 'Verify your wallet before applying.'; end if;
  if bounty.achievement = 'taught_100' and coalesce(p_students, 0) < 100 then raise exception 'Complete sessions with 100 different students to unlock this bounty.'; end if;
  insert into public.academic_bounty_claims(bounty_id, claimant_id, claimant_wallet, claimant_name, evidence, evidence_url, verified_students)
  values(p_bounty, p_actor, wallet, btrim(p_name), btrim(p_evidence), btrim(p_url), p_students)
  on conflict(bounty_id, claimant_id) do update set evidence = excluded.evidence, evidence_url = excluded.evidence_url,
    claimant_name = excluded.claimant_name, verified_students = excluded.verified_students, status = 'pending', review_note = ''
    where academic_bounty_claims.status = 'rejected'
  returning id into claim_id;
  if claim_id is null then select id into claim_id from public.academic_bounty_claims where bounty_id = p_bounty and claimant_id = p_actor; end if;
  return claim_id;
end;
$$;

create function public.review_academic_claim(p_actor uuid, p_claim uuid, p_approve boolean, p_note text, p_students integer)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare bounty public.academic_bounties; claim public.academic_bounty_claims;
begin
  select * into claim from public.academic_bounty_claims where id = p_claim;
  if not found then raise exception 'Application not found.'; end if;
  select * into bounty from public.academic_bounties where id = claim.bounty_id for update;
  select * into claim from public.academic_bounty_claims where id = p_claim for update;
  if bounty.sponsor_id <> p_actor then raise exception 'Only the sponsor can review this evidence.'; end if;
  if p_approve and claim.status in ('approved', 'paying', 'paid') then return; end if;
  if bounty.status <> 'open' or claim.status <> 'pending' then raise exception 'This bounty or application has already been reviewed.'; end if;
  if p_approve and bounty.achievement = 'taught_100' and coalesce(p_students, 0) < 100 then raise exception 'This student has not reached 100 distinct completed learners.'; end if;
  update public.academic_bounty_claims set status = case when p_approve then 'approved' else 'rejected' end,
    review_note = btrim(p_note), verified_students = p_students where id = claim.id;
  if p_approve then update public.academic_bounties set status = 'awarded' where id = bounty.id; end if;
end;
$$;

create function public.finish_academic_payment(p_claim uuid, p_signature text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare claim public.academic_bounty_claims;
begin
  select * into claim from public.academic_bounty_claims where id = p_claim;
  if not found then raise exception 'Application not found.'; end if;
  perform id from public.academic_bounties where id = claim.bounty_id for update;
  select * into claim from public.academic_bounty_claims where id = p_claim for update;
  if claim.status = 'paid' and claim.signature = p_signature then return; end if;
  if claim.status <> 'paying' or claim.signature is distinct from p_signature or p_signature is null then raise exception 'The payout receipt changed. Check the existing payout.'; end if;
  update public.academic_bounty_claims set status = 'paid', signed_payment = null where id = claim.id;
  update public.academic_bounties set status = 'paid' where id = claim.bounty_id;
  update public.academic_bounty_claims set status = 'rejected', review_note = 'This reward was awarded to another student.'
    where bounty_id = claim.bounty_id and status = 'pending';
end;
$$;
revoke all on function public.submit_academic_claim(uuid,uuid,text,text,text,integer), public.review_academic_claim(uuid,uuid,boolean,text,integer), public.finish_academic_payment(uuid,text) from public, anon, authenticated;
grant execute on function public.submit_academic_claim(uuid,uuid,text,text,text,integer), public.review_academic_claim(uuid,uuid,boolean,text,integer), public.finish_academic_payment(uuid,text) to service_role;
