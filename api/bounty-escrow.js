import { createEscrowService, cosignBountyFunding, loadEscrowBounty, cosignBountyCancellation, settleAllBounties } from '../server/bounty-escrow.js';

async function process(req, env) {
  let input = req.body;
  if (input === undefined) {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (Buffer.byteLength(body) > 100000) throw Object.assign(Error('The escrow request is too large.'), { status: 413 });
    }
    input = body;
  }
  if (typeof input === 'string') input = JSON.parse(input);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Object.assign(Error('Invalid escrow request.'), { status: 400 });
  const service = await createEscrowService(env);
  if (input.action === 'prepare') return { escrow: service.terms(input.actor, input.nonce).escrow };
  if (input.action === 'cosign') return { transactions: await cosignBountyFunding(service, input.actor, input.value, input.transactions) };
  if (input.action === 'cosign-cancel') {
    const bounty = await loadEscrowBounty(service, input.bountyId);
    return { transaction: await cosignBountyCancellation(service, bounty, input.transaction) };
  }
  throw Object.assign(Error('Unknown escrow action.'), { status: 400 });
}

export async function handleBountyEscrow(req, res, env) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'GET' && req.headers['x-vercel-cron'] === '1') {
    if (!env.CRON_SECRET || req.headers.authorization !== `Bearer ${env.CRON_SECRET}`) {
      res.statusCode = 401;
      return res.end(JSON.stringify({ error: 'Unauthorized.' }));
    }
    try {
      const service = await createEscrowService(env);
      res.statusCode = 200;
      return res.end(JSON.stringify({ results: await settleAllBounties(service) }));
    } catch (error) {
      res.statusCode = error.status || 503;
      return res.end(JSON.stringify({ error: error.message || 'Settlement unavailable.' }));
    }
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, GET');
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'Use POST for escrow operations.' }));
  }
  try {
    res.statusCode = 200;
    res.end(JSON.stringify(await process(req, env)));
  } catch (error) {
    res.statusCode = error.status || 503;
    console.error('Bounty escrow request failed', error.message);
    res.end(JSON.stringify({ error: error.message || 'The bounty escrow service is unavailable.' }));
  }
}

export default function handler(req, res) { return handleBountyEscrow(req, res, process.env); }
