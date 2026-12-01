alter table public.study_ai_orders add column settlement jsonb;
alter table public.study_ai_orders drop constraint study_ai_orders_status_check;
alter table public.study_ai_orders add constraint study_ai_orders_status_check
  check (status in ('quoted','submitted','unconfirmed','running','settling','complete','failed','review'));

-- The result and its verified token count are durable before the refund is signed.
-- Only the original receipt proof can change the settlement or claim generation.
create or replace function public.advance_study_ai_receipt(purchase_id uuid, expected_status text, changes jsonb, receipt_token text)
returns setof public.study_ai_orders
language sql security definer set search_path = public, pg_temp as $$
  update public.study_ai_orders o set
    status = changes ->> 'status',
    started_at = case when changes ->> 'status' = 'running' then now() else o.started_at end,
    recovery_started_at = case when o.status = 'review' and changes ->> 'status' = 'running' then now() else o.recovery_started_at end,
    signed_payment = case when changes ? 'signed_payment' then null else o.signed_payment end,
    prompt = case when changes ->> 'status' = 'complete' then null
                  when o.status = 'review' and changes ->> 'status' = 'running' then changes ->> 'prompt' else o.prompt end,
    title = coalesce(changes ->> 'title', o.title),
    usage = coalesce(changes -> 'usage', o.usage),
    result = case when changes ? 'result' then nullif(changes -> 'result','null'::jsonb) else o.result end,
    settlement = coalesce(changes -> 'settlement', o.settlement),
    message = case when changes ? 'message' then changes ->> 'message' else o.message end
  where o.id = purchase_id and o.user_id = (select auth.uid()) and o.status = expected_status
    and o.receipt_hash = encode(sha256(convert_to(receipt_token, 'UTF8')), 'hex')
    and (
      (o.status in ('submitted','unconfirmed') and changes ->> 'status' in ('running','unconfirmed','failed','review'))
      or (o.status = 'running' and o.recovery_started_at is not distinct from (changes ->> 'expected_recovery_started_at')::timestamptz
        and (changes ->> 'status' = 'review' or (changes ->> 'status' = 'complete' and o.quote ->> 'billing' is distinct from 'metered')))
      or (o.quote ->> 'billing' is distinct from 'metered' and o.status = 'review' and changes ->> 'status' = 'running'
        and o.recovery_started_at is null and o.signature is not null and o.result is null and o.quote ->> 'network' = 'devnet'
        and (o.started_at is not null or o.usage ->> 'errorType' = 'StudyInputError') and octet_length(changes ->> 'prompt') > 0)
      or (o.quote ->> 'billing' = 'metered' and o.settlement is null and changes ->> 'status' = 'settling'
        and (o.status in ('submitted','unconfirmed','running') or (o.status = 'review' and o.usage ->> 'awaitingMeter' = 'true'))
        and changes -> 'settlement' ->> 'outcome' in ('complete','review')
        and (changes -> 'settlement' ->> 'chargedMicros')::bigint between 0 and (o.quote ->> 'amountMicros')::bigint)
      or (o.quote ->> 'billing' = 'metered' and o.status = 'settling' and changes ->> 'status' in ('settling','complete','review')
        and (o.settlement ->> 'signature') is not distinct from (changes ->> 'expected_settlement_signature')
        and (changes ->> 'status' <> 'complete' or (o.settlement ->> 'outcome' = 'complete' and o.settlement ->> 'signature' is not null)))
    )
  returning o.*;
$$;
