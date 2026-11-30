alter table public.study_ai_orders add column receipt_hash text;

grant select on public.study_ai_orders to authenticated;
grant insert (id, user_id, wallet, treasury, kind, title, prompt, quote, status, signature,
  signed_payment, blockhash, expires_at, receipt_hash) on public.study_ai_orders to authenticated;

create policy "Wallets can read their purchase receipts"
  on public.study_ai_orders for select to authenticated using (user_id = (select auth.uid()));

create policy "Wallets can submit signed purchases"
  on public.study_ai_orders for insert to authenticated with check (
    user_id = (select auth.uid()) and status = 'submitted' and signature is not null
    and signed_payment is not null and blockhash is not null and quote ->> 'network' = 'devnet'
    and receipt_hash ~ '^[0-9a-f]{64}$'
    and exists (select 1 from public.wallet_profiles p where p.user_id = (select auth.uid())
      and p.wallet_address = study_ai_orders.wallet)
  );

-- The API retains the preimage of each genuine receipt's hash. Only its atomic
-- submitted -> running transition authorizes a Gateway call for the signed purchase.
create function public.advance_study_ai_receipt(purchase_id uuid, expected_status text, changes jsonb, receipt_token text)
returns setof public.study_ai_orders
language sql security definer set search_path = public, pg_temp as $$
  update public.study_ai_orders o set
    status = changes ->> 'status',
    started_at = case when changes ->> 'status' = 'running' then now() else o.started_at end,
    signed_payment = case when changes ? 'signed_payment' then null else o.signed_payment end,
    prompt = case when changes ->> 'status' = 'complete' then null else o.prompt end,
    title = coalesce(changes ->> 'title', o.title),
    usage = coalesce(changes -> 'usage', o.usage),
    result = coalesce(changes -> 'result', o.result),
    message = case when changes ? 'message' then changes ->> 'message' else o.message end
  where o.id = purchase_id and o.user_id = (select auth.uid()) and o.status = expected_status
    and o.receipt_hash = encode(sha256(convert_to(receipt_token, 'UTF8')), 'hex')
    and ((o.status in ('submitted', 'unconfirmed') and changes ->> 'status' in ('running','unconfirmed','failed','review'))
      or (o.status = 'running' and changes ->> 'status' in ('complete','review')))
  returning o.*;
$$;

revoke all on function public.advance_study_ai_receipt(uuid,text,jsonb,text) from public, anon;
grant execute on function public.advance_study_ai_receipt(uuid,text,jsonb,text) to authenticated;
