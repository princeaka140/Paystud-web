-- Qualify request columns that share names with the function output parameters.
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

  select request.* into v_request
  from public.study_partner_requests as request
  where request.user_id = v_user_id
  for update;

  if v_request.matched_user_id is not null then
    select request.* into v_partner
    from public.study_partner_requests as request
    where request.user_id = v_request.matched_user_id;
    return query select 'paired', v_request.thread_id, v_partner.user_id,
      v_partner.wallet_address, v_partner.display_name, v_request.topic;
    return;
  end if;

  select request.* into v_partner
  from public.study_partner_requests as request
  where request.user_id <> v_user_id
    and request.matched_user_id is null
    and lower(request.topic) = lower(v_topic)
  order by request.created_at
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

notify pgrst, 'reload schema';
