import { createClient } from '@supabase/supabase-js';
import { listConversations } from '../server/conversations.js';

export async function handleConversations(req, res, env) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const reply = (status, body) => {
    res.statusCode = status;
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return reply(405, { error: 'Method not allowed.' });
  }
  const authorization = req.headers.authorization;
  if (typeof authorization !== 'string' || !/^Bearer \S+$/i.test(authorization)) {
    return reply(401, { error: 'Verify your wallet to open your conversations.' });
  }
  const url = env.SUPABASE_URL?.trim() || env.VITE_SUPABASE_URL?.trim();
  const key = env.SUPABASE_PUBLISHABLE_KEY?.trim() || env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || env.SUPABASE_ANON_KEY?.trim();
  const serverKey = env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key || !serverKey) {
    return reply(503, { error: 'The conversation service is temporarily unavailable.' });
  }
  try {
    const options = { auth: { persistSession: false, autoRefreshToken: false } };
    const userDb = createClient(url, key, { ...options, global: { headers: { Authorization: authorization } } });
    const { data: identity, error: identityError } = await userDb.auth.getUser(authorization.split(' ')[1]);
    if (identityError || !identity.user) {
      return reply(401, { error: 'Your wallet session expired. Sign in again.' });
    }
    const { data: profile, error: profileError } = await userDb.from('wallet_profiles')
      .select('wallet_address').eq('user_id', identity.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile?.wallet_address || profile.wallet_address !== req.headers['x-wallet-address']) {
      return reply(403, { error: 'Verify your connected wallet to access its conversations.' });
    }
    const db = createClient(url, serverKey, options);
    return reply(200, await listConversations(db, identity.user.id, profile.wallet_address, userDb));
  } catch (error) {
    console.error('Conversation inbox failed:', error);
    return reply(503, { error: "Couldn't load your conversations. Try again." });
  }
}

export default function handler(req, res) {
  return handleConversations(req, res, process.env);
}