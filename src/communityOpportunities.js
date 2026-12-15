import { supabase, supabaseConfigured } from './supabaseClient.js';

const pageSize = 25;
const claimFields = 'id,bounty_id,claimant_id,claimant_wallet,claimant_name,evidence,evidence_url,verified_students,status,review_note,signature,created_at';
export function opportunityError(error) {
  if (['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error?.code)) {
    return 'Academic bounties need the academic bounties migration applied in Supabase.';
  }
  return error?.message || 'The request could not be completed.';
}
function dataOf(result) {
  if (result.error) throw Error(opportunityError(result.error));
  return result.data;
}
function database() {
  if (!supabaseConfigured || !supabase) throw Error('Community features are unavailable. Configure the Supabase project settings.');
  return supabase;
}
export async function listBounties({ wallet, view, search, offset = 0 }) {
  let query = database().from('academic_bounties').select('*');
  query = view === 'mine' ? query.eq('sponsor_wallet', wallet) : query.eq('status', 'open');
  if (search.trim()) query = query.ilike('title', '%' + search.trim().replace(/[\\%_]/g, '\\$&') + '%');
  return dataOf(await query.order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + pageSize - 1));
}
export async function listBountyClaims({ wallet, bountyId, offset = 0 }) {
  let query = database().from('academic_bounty_claims').select(claimFields + ',bounty:academic_bounties(*)');
  query = bountyId ? query.eq('bounty_id', bountyId) : query.eq('claimant_wallet', wallet);
  return dataOf(await query.order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + pageSize - 1));
}
export async function bountyRequest(session, wallet, action, fields = {}) {
  const response = await fetch('/api/academic-bounties', { method: 'POST', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
    body: JSON.stringify({ ...fields, action, wallet }) });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw Error(body?.error || 'The bounty service could not be reached. Reopen your application to check its status.');
  return body;
}
