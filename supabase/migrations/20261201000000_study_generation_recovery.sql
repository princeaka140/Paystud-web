alter table public.study_ai_orders add column recovery_started_at timestamptz;

create or replace function public.advance_study_ai_receipt(purchase_id uuid, expected_status text, changes jsonb, receipt_token text)
returns setof public.study_ai_orders
language sql security definer set search_path = public, pg_temp as $$
  update public.study_ai_orders o set
    status = changes ->> 'status',
    started_at = case when changes ->> 'status' = 'running' then now() else o.started_at end,
    recovery_started_at = case when o.status = 'review' then now() else o.recovery_started_at end,
    signed_payment = case when changes ? 'signed_payment' then null else o.signed_payment end,
    prompt = case when changes ->> 'status' = 'complete' then null
                  when o.status = 'review' then changes ->> 'prompt' else o.prompt end,
    title = coalesce(changes ->> 'title', o.title),
    usage = coalesce(changes -> 'usage', o.usage),
    result = coalesce(changes -> 'result', o.result),
    message = case when changes ? 'message' then changes ->> 'message' else o.message end
  where o.id = purchase_id and o.user_id = (select auth.uid()) and o.status = expected_status
    and o.receipt_hash = encode(sha256(convert_to(receipt_token, 'UTF8')), 'hex')
    and (
      (o.status in ('submitted', 'unconfirmed') and changes ->> 'status' in ('running','unconfirmed','failed','review'))
      or (o.status = 'running' and changes ->> 'status' in ('complete','review')
        -- A late response from the original generation cannot finish the replacement.
        and o.recovery_started_at is not distinct from (changes ->> 'expected_recovery_started_at')::timestamptz)
      or (o.status = 'review' and changes ->> 'status' = 'running' and o.recovery_started_at is null
        and o.signature is not null and o.result is null and o.quote ->> 'network' = 'devnet'
        and (o.started_at is not null or o.usage ->> 'errorType' = 'StudyInputError')
        and octet_length(changes ->> 'prompt') between 1 and 12000)
    )
  returning o.*;
$$;
