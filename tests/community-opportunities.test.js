import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { ACHIEVEMENTS, completedLearners, rewardMicros } from '../shared/academicBounties.js';
import { buildStudyPayment, DEFAULT_DEVNET_MINT, studyTokenAccount } from '../shared/studyPayment.js';
import { verifyCompletedLearners } from '../server/academic-bounties.js';
import { handleAcademicBounties } from '../api/academic-bounties.js';

test('achievement awards enforce their rules in PostgreSQL', async t => {
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    grant usage on schema auth to authenticated, service_role;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    create table public.wallet_profiles(user_id uuid primary key references auth.users, wallet_address text not null unique);
    alter table public.wallet_profiles enable row level security;
    grant select on public.wallet_profiles to authenticated, service_role;
    create policy own_wallet on public.wallet_profiles for select to authenticated using (user_id = auth.uid());
    create table public.dm_threads(id uuid primary key default gen_random_uuid(), kind text not null check (kind in ('study_partner', 'tutor_session')),
      reference_id text not null, participant_a uuid references auth.users, participant_b uuid references auth.users, unique(kind, reference_id));
    alter table public.dm_threads enable row level security;
    grant select on public.dm_threads to authenticated;
    create policy private_threads on public.dm_threads for select to authenticated using (auth.uid() in (participant_a, participant_b));
  `);
  await database.exec(readFileSync(new URL('../supabase/migrations/20261215000000_book_loop_and_academic_bounties.sql', import.meta.url), 'utf8'));
  const people = Array.from({ length: 4 }, () => ({ id: crypto.randomUUID(), wallet: Keypair.generate().publicKey.toBase58() }));
  const [donor, student, other, stranger] = people;
  for (const person of people) {
    await database.query('insert into auth.users values ($1)', [person.id]);
    await database.query('insert into wallet_profiles values ($1, $2)', [person.id, person.wallet]);
  }
  async function as(person, role = 'authenticated') {
    assert.ok(['authenticated', 'anon', 'service_role'].includes(role));
    await database.exec('set role ' + role);
    await database.query("select set_config('request.jwt.claim.sub', $1, false)", [person?.id || '']);
  }
  const rows = async (sql, parameters = []) => (await database.query(sql, parameters)).rows;
  let bountyId, claimId;

  await t.test('the teaching threshold is enforced by the trusted claim function', async () => {
    await as(null, 'service_role');
    bountyId = (await rows(`insert into academic_bounties(sponsor_id,sponsor_wallet,sponsor_name,title,description,achievement,requirement,amount_micros,mint,decimals,symbol)
      values($1,$2,'Donor','100 learners','Celebrate teaching','taught_100','100 distinct completed learners',1000000,$3,6,'USDC') returning id`, [donor.id, donor.wallet, DEFAULT_DEVNET_MINT]))[0].id;
    const parameters = [student.id, bountyId, 'Student', 'I taught these learners', '', 99];
    await assert.rejects(database.query('select submit_academic_claim($1,$2,$3,$4,$5,$6)', parameters), /100 different students/);
    parameters[5] = 100;
    claimId = (await rows('select submit_academic_claim($1,$2,$3,$4,$5,$6) as id', parameters))[0].id;
    assert.equal((await rows('select submit_academic_claim($1,$2,$3,$4,$5,$6) as id', parameters))[0].id, claimId);
    await as(student);
    assert.equal((await rows('select id from academic_bounty_claims')).length, 1);
    await assert.rejects(database.query('select signed_payment from academic_bounty_claims'), /permission denied/);
    await assert.rejects(database.query("select review_academic_claim($1,$2,true,'',100)", [donor.id, claimId]), /permission denied/);
    await as(stranger);
    assert.equal((await rows('select id from academic_bounty_claims')).length, 0);
  });
  await t.test('sponsor approval unlocks one award and only its receipt can finish payment', async () => {
    await as(null, 'service_role');
    const competing = (await rows("select submit_academic_claim($1,$2,'Other','Evidence','',101) as id", [other.id, bountyId]))[0].id;
    await assert.rejects(database.query("select review_academic_claim($1,$2,true,'',100)", [stranger.id, claimId]), /Only the sponsor/);
    await database.query("select review_academic_claim($1,$2,true,'Verified on-chain',100)", [donor.id, claimId]);
    await assert.rejects(database.query("select review_academic_claim($1,$2,true,'',101)", [donor.id, competing]), /already been reviewed/);
    await assert.rejects(database.query("select finish_academic_payment($1,'fake')", [claimId]), /receipt changed/);
    await database.query("update academic_bounty_claims set status='paying',signature='test-signature',signed_payment='private' where id=$1", [claimId]);
    await database.query("select finish_academic_payment($1,'test-signature')", [claimId]);
    await database.query("select finish_academic_payment($1,'test-signature')", [claimId]);
    assert.equal((await rows('select status from academic_bounties where id=$1', [bountyId]))[0].status, 'paid');
    const paid = (await rows('select * from academic_bounty_claims where id=$1', [claimId]))[0];
    assert.equal(paid.signed_payment, null);
    assert.equal(paid.status, 'paid');
    assert.equal((await rows('select status from academic_bounty_claims where id=$1', [competing]))[0].status, 'rejected');
  });
  await t.test('honours evidence waits for review and rejected applicants can correct it', async () => {
    await as(null, 'service_role');
    const honours = (await rows(`insert into academic_bounties(sponsor_id,sponsor_wallet,sponsor_name,title,description,achievement,requirement,amount_micros,mint,decimals,symbol)
      values($1,$2,'Sponsor','First class graduate','Honours award','first_class','Academic record',1000000,$3,6,'USDC') returning id`, [donor.id, donor.wallet, DEFAULT_DEVNET_MINT]))[0].id;
    const application = [student.id, honours, 'Graduate', 'Degree information', 'https://university.example/record', null];
    const id = (await rows('select submit_academic_claim($1,$2,$3,$4,$5,$6) as id', application))[0].id;
    assert.equal((await rows('select status from academic_bounty_claims where id=$1', [id]))[0].status, 'pending');
    await database.query("select review_academic_claim($1,$2,false,'Please provide the graduation year',null)", [donor.id, id]);
    application[3] = 'First class honours, graduated 2026';
    assert.equal((await rows('select submit_academic_claim($1,$2,$3,$4,$5,$6) as id', application))[0].id, id);
    const resubmitted = (await rows('select * from academic_bounty_claims where id=$1', [id]))[0];
    assert.equal(resubmitted.status, 'pending');
    assert.equal(resubmitted.evidence, application[3]);
    await database.query("select review_academic_claim($1,$2,true,'Verified academic record',null)", [donor.id, id]);
    assert.equal((await rows('select status from academic_bounty_claims where id=$1', [id]))[0].status, 'approved');
  });
});

test('teaching achievements count distinct completed students using verified program accounts', async () => {
  const tutor = Keypair.generate().publicKey;
  const student = Keypair.generate().publicKey;
  const program = new PublicKey('DsfJSf1GFf1v2M2oxYYFRcLtNoKTFkRcnhT8vwtQPa1v');
  function offer(status, learner = student, teacher = tutor, topic = '') {
    const topicBytes = Buffer.from(topic);
    const data = Buffer.alloc(160 + topicBytes.length);
    data.set([215, 88, 60, 71, 170, 162, 73, 229]);
    data.set(teacher.toBytes(), 8); data.set(learner.toBytes(), 40);
    data.writeUInt32LE(topicBytes.length, 112); data.set(topicBytes, 116); data[140 + topicBytes.length] = status;
    return { account: { data, owner: program } };
  }
  const offers = [offer(3), offer(3), offer(2, Keypair.generate().publicKey), offer(3, tutor), offer(3, PublicKey.default), offer(3, student, Keypair.generate().publicKey)];
  offers.push(offer(3, Keypair.generate().publicKey, tutor, 'BookLoop:Physics'));
  const connection = { getProgramAccounts: async (_program, options) => { assert.equal(options.commitment, 'finalized'); return offers; } };
  assert.equal(await verifyCompletedLearners(connection, tutor.toBase58()), 1);
  assert.equal(completedLearners([{ tutor, student, status: 'completed' }, { tutor, student, status: 'completed' }, { tutor, student: tutor, status: 'completed' }], tutor.toBase58()), 1);
  assert.equal(completedLearners([{ tutor, student, status: 'completed', topic: 'BookLoop:Physics' }], tutor.toBase58()), 0);
  assert.equal(rewardMicros('0.00112'), 1120);
  for (const value of ['0', '-1', '1e3', '0.0000001', 'Infinity']) assert.throws(() => rewardMicros(value));
  assert.ok(ACHIEVEMENTS.first_class.requirement);
});

test('bounty configuration identifies a missing server key before making network requests', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Missing configuration must not contact Supabase'));
  const response = { setHeader() {}, end(body) { this.body = JSON.parse(body); } };
  await handleAcademicBounties({ method: 'POST', headers: { authorization: 'Bearer session' }, body: {} }, response, {
    VITE_SUPABASE_URL: 'https://bounty.example', VITE_SUPABASE_PUBLISHABLE_KEY: 'public-key',
    SUPABASE_SECRET_KEY: ' ', SUPABASE_SERVICE_ROLE_KEY: '',
  });
  assert.equal(response.statusCode, 503);
  assert.match(response.body.error, /SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY/);
});

test('the bounty API saves one signed reward before broadcasting and verifies its recipient', async t => {
  const payer = Keypair.generate();
  const recipient = Keypair.generate().publicKey;
  const userId = crypto.randomUUID();
  const bounty = { id: crypto.randomUUID(), sponsor_id: userId, sponsor_wallet: payer.publicKey.toBase58(), status: 'awarded',
    amount_micros: 1000000, mint: DEFAULT_DEVNET_MINT, decimals: 6, symbol: 'USDC' };
  let claim = { id: crypto.randomUUID(), bounty_id: bounty.id, claimant_wallet: recipient.toBase58(), status: 'approved', signature: null };
  const blockhash = Keypair.generate().publicKey.toBase58();
  const env = { VITE_SUPABASE_URL: 'https://bounty.example', VITE_SUPABASE_PUBLISHABLE_KEY: 'public-key', SUPABASE_SECRET_KEY: ' server-key ' };
  let saved = false, finalized = false, broadcasts = 0, approvedSignature;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname;
    if (path === '/auth/v1/user') return Response.json({ id: userId });
    if (path === '/rest/v1/wallet_profiles') return Response.json({ wallet_address: payer.publicKey.toBase58() });
    if (path === '/rest/v1/academic_bounties') return Response.json(bounty);
    if (path === '/rest/v1/academic_bounty_claims') {
      if (init.method === 'PATCH') {
        assert.equal(saved, false);
        claim = { ...claim, ...JSON.parse(init.body) }; saved = true;
      }
      return Response.json(claim);
    }
    if (path === '/rest/v1/rpc/finish_academic_payment') {
      assert.equal(finalized, true);
      claim = { ...claim, status: 'paid', signed_payment: null }; bounty.status = 'paid';
      return Response.json(null);
    }
    assert.fail('Unexpected request ' + path);
  });
  t.mock.method(Connection.prototype, 'getGenesisHash', async () => 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
  t.mock.method(Connection.prototype, 'getLatestBlockhash', async () => ({ blockhash }));
  t.mock.method(Connection.prototype, 'isBlockhashValid', async () => ({ value: true }));
  t.mock.method(Connection.prototype, 'getSignatureStatuses', async () => ({ value: [null] }));
  t.mock.method(Connection.prototype, 'sendRawTransaction', async raw => {
    assert.equal(saved, true); assert.equal(raw.toString('base64'), claim.signed_payment); broadcasts++; approvedSignature = claim.signature; return claim.signature;
  });
  t.mock.method(Connection.prototype, 'getParsedTransaction', async () => {
    if (!finalized) return null;
    return { transaction: { signatures: [claim.signature], message: { accountKeys: [
      { pubkey: payer.publicKey, signer: true }, { pubkey: studyTokenAccount(recipient, DEFAULT_DEVNET_MINT) },
    ] } }, meta: { err: null, preTokenBalances: [], postTokenBalances: [{ accountIndex: 1, owner: recipient.toBase58(),
      mint: DEFAULT_DEVNET_MINT, uiTokenAmount: { amount: '1000000', decimals: 6 } }] } };
  });
  async function api(action, fields = {}, authorization = 'Bearer session') {
    const response = { setHeader() {}, end(body) { this.body = JSON.parse(body); } };
    await handleAcademicBounties({ method: 'POST', headers: { authorization }, body: { wallet: payer.publicKey.toBase58(), action, bountyId: bounty.id, claimId: claim.id, ...fields } }, response, env);
    return response;
  }
  assert.equal((await api('prepare_payment', {}, '')).statusCode, 401);
  assert.equal((await api('prepare_payment', { wallet: recipient.toBase58() })).statusCode, 403);
  claim.status = 'pending';
  assert.equal((await api('prepare_payment')).statusCode, 409);
  claim.status = 'approved';
  const prepared = await api('prepare_payment');
  assert.equal(prepared.statusCode, 200);
  env.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SECRET_KEY;
  delete env.SUPABASE_SECRET_KEY;
  const tampered = buildStudyPayment({ ...prepared.body.order, treasury: Keypair.generate().publicKey.toBase58() }, blockhash);
  tampered.sign(payer);
  assert.equal((await api('submit_payment', { signedPayment: tampered.serialize().toString('base64') })).statusCode, 400);
  assert.equal(saved, false);
  assert.equal(broadcasts, 0);
  const payment = buildStudyPayment(prepared.body.order, prepared.body.blockhash);
  assert.equal(payment.instructions.length, 3);
  payment.sign(payer);
  const fields = { signedPayment: payment.serialize().toString('base64') };
  assert.equal((await api('submit_payment', fields)).statusCode, 200);
  const retry = await api('submit_payment', fields);
  assert.equal(retry.body.claim.signature, approvedSignature);
  assert.equal(retry.body.claim.signed_payment, undefined);
  assert.ok(broadcasts >= 1);
  finalized = true;
  const paid = await api('check_payment');
  assert.equal(paid.body.claim.status, 'paid');
  assert.equal((await api('prepare_payment')).body.blockhash, undefined);
});
