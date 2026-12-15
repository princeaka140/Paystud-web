import { createClient } from '@supabase/supabase-js';
import { ACHIEVEMENTS, rewardMicros } from '../shared/academicBounties.js';
import { devnetToken, studyTokenAmount } from '../shared/studyPayment.js';
import { bountyPaymentOrder, verifyCompletedLearners } from '../server/academic-bounties.js';
import { devnetConnection, inspectOrBroadcast, SignedPaymentError, verifySignedPayment } from '../server/study-ai/payments.js';

class BountyError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new BountyError(status, message); };
const uuid = value => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
function field(value, label, maximum, optional = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  if ((!optional && !text) || text.length > maximum) fail(400, `Enter ${label} within ${maximum} characters.`);
  return text;
}
function checked(result) {
  if (!result.error) return result.data;
  if (['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205'].includes(result.error.code)) {
    fail(503, 'Academic bounties need the academic bounties migration applied in Supabase.');
  }
  if (result.error.code === 'P0001') fail(409, result.error.message);
  throw result.error;
}
const publicClaim = claim => {
  const { signed_payment, blockhash, ...view } = claim;
  return view;
};

async function processRequest(req, env) {
  const authorization = req.headers.authorization;
  if (!/^Bearer \S+$/i.test(authorization ?? '')) fail(401, 'Verify your wallet to use academic bounties.');
  const url = env.SUPABASE_URL?.trim() || env.VITE_SUPABASE_URL?.trim();
  const key = env.SUPABASE_PUBLISHABLE_KEY?.trim() || env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || env.SUPABASE_ANON_KEY?.trim();
  const serverKey = env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) fail(503, 'Academic bounties need the Supabase project URL and publishable key configured on the server.');
  if (!serverKey) fail(503, 'Academic bounty verification needs SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY configured on the server.');
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const userDb = createClient(url, key, { ...options, global: { headers: { Authorization: authorization } } });
  const { data: identity, error: identityError } = await userDb.auth.getUser(authorization.split(' ')[1]);
  if (identityError || !identity.user) fail(401, 'Your wallet session expired. Sign in again.');
  const profile = checked(await userDb.from('wallet_profiles').select('wallet_address').eq('user_id', identity.user.id).maybeSingle());
  let input = req.body;
  if (input === undefined) {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (Buffer.byteLength(body) > 20000) fail(413, 'This bounty request is too large.');
    }
    input = body;
  }
  if (typeof input === 'string') {
    if (Buffer.byteLength(input) > 20000) fail(413, 'This bounty request is too large.');
    try { input = JSON.parse(input); } catch { fail(400, 'Invalid bounty request.'); }
  }
  if (!input || Array.isArray(input) || typeof input !== 'object') fail(400, 'Invalid bounty request.');
  if (!profile?.wallet_address || profile.wallet_address !== input.wallet) fail(403, 'Your verified wallet must match the connected wallet.');
  const db = createClient(url, serverKey, options);
  const actor = identity.user.id;
  const wallet = profile.wallet_address;
  if (input.action === 'create') {
    if (!Object.hasOwn(ACHIEVEMENTS, input.achievement)) fail(400, 'Choose an academic achievement.');
    let amount;
    try { amount = rewardMicros(input.reward); } catch (error) { fail(400, error.message); }
    const token = devnetToken(env);
    try { studyTokenAmount({ ...token, amountMicros: amount }); } catch { fail(400, 'The reward is smaller than this token supports.'); }
    const bounty = checked(await db.from('academic_bounties').insert({ sponsor_id: actor, sponsor_wallet: wallet,
      sponsor_name: field(input.name, 'your display name', 64), title: field(input.title, 'a bounty title', 120),
      description: field(input.description, 'a bounty description', 2000), achievement: input.achievement,
      requirement: field(input.requirement, 'the achievement evidence required', 1200), amount_micros: amount,
      mint: token.mint, decimals: token.decimals, symbol: token.symbol,
    }).select().single());
    return { bounty };
  }
  if (!['apply', 'close', 'review', 'prepare_payment', 'submit_payment', 'check_payment'].includes(input.action)) fail(400, 'Unknown bounty action.');
  if (!uuid(input.bountyId)) fail(400, 'Invalid bounty ID.');
  const bounty = checked(await db.from('academic_bounties').select().eq('id', input.bountyId).maybeSingle());
  if (!bounty) fail(404, 'This bounty was not found.');
  if (input.action === 'apply') {
    const evidence = field(input.evidence, 'your achievement evidence', 3000);
    const evidenceUrl = field(input.evidenceUrl, 'an evidence link', 2000, true);
    if (evidenceUrl) {
      try { if (!['https:', 'http:'].includes(new URL(evidenceUrl).protocol)) throw Error(); }
      catch { fail(400, 'Use an https or http evidence link.'); }
    }
    let students = null;
    if (bounty.achievement === 'taught_100') students = await verifyCompletedLearners(await devnetConnection(env), wallet);
    const claimId = checked(await db.rpc('submit_academic_claim', { p_actor: actor, p_bounty: bounty.id,
      p_name: field(input.name, 'your display name', 64), p_evidence: evidence, p_url: evidenceUrl, p_students: students }));
    return { claimId };
  }
  if (bounty.sponsor_id !== actor) fail(403, 'Only the bounty sponsor can perform this action.');
  if (input.action === 'close') {
    const closed = checked(await db.from('academic_bounties').update({ status: 'closed' }).eq('id', bounty.id).eq('status', 'open').select('id'));
    if (!closed.length && bounty.status !== 'closed') fail(409, 'This bounty already has an approved recipient.');
    return { closed: true };
  }
  if (!uuid(input.claimId)) fail(400, 'Invalid application ID.');
  let claim = checked(await db.from('academic_bounty_claims').select().eq('id', input.claimId).eq('bounty_id', bounty.id).maybeSingle());
  if (!claim) fail(404, 'This application was not found.');
  if (input.action === 'review') {
    if (typeof input.approve !== 'boolean') fail(400, 'Choose whether to approve this achievement.');
    let students = claim.verified_students;
    if (input.approve && bounty.achievement === 'taught_100') students = await verifyCompletedLearners(await devnetConnection(env), claim.claimant_wallet);
    checked(await db.rpc('review_academic_claim', { p_actor: actor, p_claim: claim.id, p_approve: input.approve,
      p_note: field(input.note, 'a review note', 1200, true), p_students: students }));
    return { reviewed: true };
  }
  if (claim.status === 'paid') return { claim: publicClaim(claim) };
  if (!['approved', 'paying'].includes(claim.status) || bounty.status !== 'awarded') fail(409, 'Approve this achievement before paying its reward.');
  const connection = await devnetConnection(env);
  if (claim.status === 'paying') {
    const state = await inspectOrBroadcast(connection, bountyPaymentOrder(bounty, claim));
    if (state === 'paid') {
      checked(await db.rpc('finish_academic_payment', { p_claim: claim.id, p_signature: claim.signature }));
      return { claim: publicClaim({ ...claim, status: 'paid' }) };
    }
    if (state === 'failed') {
      const reset = checked(await db.from('academic_bounty_claims').update({ status: 'approved', signature: null, signed_payment: null, blockhash: null })
        .eq('id', claim.id).eq('status', 'paying').eq('signature', claim.signature).select().maybeSingle());
      return { claim: publicClaim(reset ?? claim), message: 'The transfer failed on devnet. You can approve a new reward payment.' };
    }
    return { claim: publicClaim(claim), message: state === 'unconfirmed' || state === 'review'
      ? 'The original payout needs a receipt check. Keep its signature before approving any other transfer.' : 'Waiting for the reward transfer to finalize on devnet.' };
  }
  if (input.action === 'check_payment') return { claim: publicClaim(claim) };
  const order = bountyPaymentOrder(bounty, claim);
  if (input.action === 'prepare_payment') {
    const { blockhash } = await connection.getLatestBlockhash('finalized');
    return { order, blockhash };
  }
  const payment = await verifySignedPayment(order, input.signedPayment, connection);
  if (!(await connection.isBlockhashValid(payment.blockhash, { commitment: 'finalized' })).value) fail(409, 'The wallet signature expired. Prepare the reward payment again.');
  const saved = checked(await db.from('academic_bounty_claims').update({ ...payment, status: 'paying' })
    .eq('id', claim.id).eq('status', 'approved').is('signature', null).select().maybeSingle());
  claim = saved ?? checked(await db.from('academic_bounty_claims').select().eq('id', claim.id).single());
  if (saved) await inspectOrBroadcast(connection, bountyPaymentOrder(bounty, saved));
  return { claim: publicClaim(claim), message: 'Reward submitted. Check the payout to confirm completion.' };
}

export async function handleAcademicBounties(req, res, env) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'Use POST for academic bounties.' }));
  }
  try {
    const result = await processRequest(req, env);
    res.statusCode = 200;
    res.end(JSON.stringify(result));
  } catch (error) {
    res.statusCode = error instanceof BountyError ? error.status : error instanceof SignedPaymentError ? 400 : 503;
    if (!(error instanceof BountyError || error instanceof SignedPaymentError)) console.error('Academic bounty request failed', error.code ?? error.name);
    res.end(JSON.stringify({ error: error instanceof BountyError || error instanceof SignedPaymentError ? error.message : 'Academic bounties could not be reached. Check the existing application before paying again.' }));
  }
}
export default function handler(req, res) { return handleAcademicBounties(req, res, process.env); }
