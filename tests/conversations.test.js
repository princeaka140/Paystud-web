import test from 'node:test';
import assert from 'node:assert/strict';
import { listConversations } from '../server/conversations.js';
import { handleConversations } from '../api/conversations.js';

function inboxClient(tables, calls) {
  return { from(table) {
    const filters = [];
    const call = { table, filters, orders: [], limits: [] };
    calls.push(call);
    const query = {
      select() { return query; },
      eq(field, value) { filters.push(row => row[field] === value); return query; },
      or(expression) {
        call.membership = expression;
        filters.push(row => expression.split(',').some(condition => {
          const [field, operator, value] = condition.split('.');
          assert.equal(operator, 'eq');
          return row[field] === value;
        }));
        return query;
      },
      order(field, options) { call.orders.push({ field, ...options }); return query; },
      limit(count, options) { call.limits.push({ count, ...options }); return query; },
      in(field, values) { filters.push(row => values.includes(row[field])); return query; },
      range(start, end) { call.range = [start, end]; return Promise.resolve({ data: tables[table].filter(row => filters.every(filter => filter(row))).slice(start, end + 1) }); },
      then(resolve) { return Promise.resolve({ data: tables[table].filter(row => filters.every(filter => filter(row))) }).then(resolve); },
    };
    return query;
  } };
}

test('conversation inbox only exposes owned threads, pending requests and their participants', async () => {
  const calls = [];
  const result = await listConversations(inboxClient({
    dm_threads: [
      { id: 'old-active', participant_a: 'me', participant_b: 'peer', created_at: '2026-01-01', dm_messages: [{ body: 'Latest private message', sender_id: 'me', created_at: '2026-12-15' }] },
      { id: 'new-empty', participant_a: 'other', participant_b: 'me', created_at: '2026-12-01', dm_messages: [] },
      { id: 'unrelated', participant_a: 'stranger', participant_b: 'outsider', dm_messages: [{ body: 'secret' }] },
    ],
    dm_message_requests: [
      { id: 'incoming', status: 'pending', sender_wallet: 'peer-wallet', recipient_wallet: 'my-wallet', initial_message: 'Help with physics' },
      { id: 'outgoing', status: 'pending', sender_wallet: 'my-wallet', recipient_wallet: 'other-wallet' },
      { id: 'accepted', status: 'accepted', sender_wallet: 'my-wallet', recipient_wallet: 'peer-wallet' },
      { id: 'unrelated', status: 'pending', sender_wallet: 'stranger', recipient_wallet: 'outsider' },
    ],
    wallet_profiles: [{ user_id: 'peer', wallet_address: 'peer-wallet' }, { user_id: 'other', wallet_address: 'other-wallet' }, { user_id: 'stranger', wallet_address: 'secret-wallet' }],
  }, calls), 'me', 'my-wallet');
  assert.deepEqual(result.threads.map(row => row.id), ['old-active', 'new-empty']);
  assert.equal(result.threads[0].lastMessage.fromMe, true);
  assert.equal(result.threads[0].otherWallet, 'peer-wallet');
  assert.equal(result.threads[1].lastMessage, null);
  assert.deepEqual(result.requests.map(row => [row.id, row.incoming, row.otherWallet]), [['incoming', true, 'peer-wallet'], ['outgoing', false, 'other-wallet']]);
  assert.equal(JSON.stringify(result).includes('secret'), false);
  const threadQuery = calls.find(call => call.table === 'dm_threads');
  assert.deepEqual(threadQuery.limits, [{ count: 1, referencedTable: 'dm_messages' }]);
  assert.ok(threadQuery.orders.some(order => order.referencedTable === 'dm_messages' && order.ascending === false));
});

test('conversation inbox includes older threads beyond the database page size', async () => {
  const calls = [];
  const threads = Array.from({ length: 201 }, (_, index) => ({ id: String(index), participant_a: 'me', participant_b: 'peer', created_at: '2026-12-01', dm_messages: [] }));
  const result = await listConversations(inboxClient({ dm_threads: threads, dm_message_requests: [], wallet_profiles: [{ user_id: 'peer', wallet_address: 'peer-wallet' }] }, calls), 'me', 'my-wallet');
  assert.equal(result.threads.length, 201);
  assert.deepEqual(calls.filter(call => call.table === 'dm_threads').map(call => call.range), [[0, 199], [200, 399]]);
});

test('conversation inbox surfaces database failures instead of presenting an empty inbox', async () => {
  const failingQuery = { select() { return this; }, or() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; }, range() { return Promise.resolve({ error: new Error('Messaging unavailable') }); } };
  await assert.rejects(listConversations({ from: () => failingQuery }, 'me', 'my-wallet'), /Messaging unavailable/);
});
const apiEnv = { VITE_SUPABASE_URL: 'https://fixture.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'public-key', SUPABASE_SECRET_KEY: 'server-key' };
async function callInbox(headers = {}, env = apiEnv, method = 'GET') {
  const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, end(value) { this.body = JSON.parse(value); } };
  await handleConversations({ method, headers }, response, env);
  return response;
}

test('inbox API requires wallet authentication and never caches private conversations', async () => {
  const response = await callInbox();
  assert.equal(response.statusCode, 401);
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
  assert.equal((await callInbox({}, apiEnv, 'POST')).statusCode, 405);
  assert.equal((await callInbox({ authorization: 'Bearer session' }, {})).statusCode, 503);
});

test('inbox API rejects expired sessions and mismatched wallets before using its server key', async t => {
  let authorized = false;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    requests.push(url.pathname);
    if (url.pathname === '/auth/v1/user') {
      return new Response(JSON.stringify(authorized ? { id: 'me' } : { message: 'Session expired' }), { status: authorized ? 200 : 401, headers: { 'Content-Type': 'application/json' } });
    }
    assert.equal(url.pathname, '/rest/v1/wallet_profiles');
    assert.equal(new Headers(options.headers).get('apikey'), 'public-key');
    return new Response(JSON.stringify([{ wallet_address: 'my-wallet' }]), { headers: { 'Content-Type': 'application/json' } });
  });
  assert.equal((await callInbox({ authorization: 'Bearer session', 'x-wallet-address': 'my-wallet' })).statusCode, 401);
  authorized = true;
  assert.equal((await callInbox({ authorization: 'Bearer session', 'x-wallet-address': 'another-wallet' })).statusCode, 403);
  assert.equal(requests.includes('/rest/v1/dm_threads'), false);
});

test('inbox API loads existing messaging tables using the verified identity', async t => {
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    const headers = new Headers(options.headers);
    let data;
    if (url.pathname === '/auth/v1/user') data = { id: 'me' };
    else if (url.pathname === '/rest/v1/wallet_profiles' && headers.get('apikey') === 'public-key') data = [{ wallet_address: 'my-wallet' }];
    else {
      if (url.pathname === '/rest/v1/dm_threads') {
        assert.equal(headers.get('apikey'), 'public-key');
        assert.equal(headers.get('authorization'), 'Bearer session');
        assert.equal(url.searchParams.get('or'), '(participant_a.eq.me,participant_b.eq.me)');
        assert.equal(url.searchParams.get('dm_messages.limit'), '1');
        data = [{ id: 'chat', participant_a: 'me', participant_b: 'peer', created_at: '2026-12-15', dm_messages: [{ body: 'Hello', sender_id: 'peer', created_at: '2026-12-15' }] }];
      } else if (url.pathname === '/rest/v1/dm_message_requests') {
        assert.equal(headers.get('apikey'), 'server-key');
        assert.equal(url.searchParams.get('or'), '(sender_wallet.eq.my-wallet,recipient_wallet.eq.my-wallet)');
        assert.equal(url.searchParams.get('status'), 'eq.pending');
        data = [];
      } else {
        assert.equal(url.pathname, '/rest/v1/wallet_profiles');
        assert.equal(url.searchParams.get('user_id'), 'in.(peer)');
        data = [{ user_id: 'peer', wallet_address: 'peer-wallet' }];
      }
    }
    return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
  });
  const response = await callInbox({ authorization: 'Bearer session', 'x-wallet-address': 'my-wallet' });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.threads[0].otherWallet, 'peer-wallet');
  assert.equal(response.body.threads[0].lastMessage.body, 'Hello');
  assert.equal(JSON.stringify(response.body).includes('server-key'), false);
});