import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

test('study partner migration fixes ambiguous topics and preserves matching and existing chats', async t => {
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    create table wallet_profiles(user_id uuid primary key, wallet_address text not null);
    create table dm_threads(
      id uuid primary key default gen_random_uuid(), kind text not null, reference_id text not null,
      participant_a uuid not null, participant_b uuid not null, unique(kind, reference_id)
    );
    create table study_partner_requests(
      user_id uuid primary key, wallet_address text not null, display_name text not null, topic text not null,
      matched_user_id uuid, thread_id uuid references dm_threads, created_at timestamptz not null default now()
    );
  `);
  const original = readFileSync(new URL('../supabase/migrations/20261128000000_private_messaging.sql', import.meta.url), 'utf8');
  const functionStart = original.indexOf('create or replace function public.find_study_partner(');
  const functionEnd = original.indexOf('create or replace function public.cancel_study_partner_request()', functionStart);
  await database.exec(original.slice(functionStart, functionEnd));
  const students = Array.from({ length: 3 }, () => crypto.randomUUID());
  for (const [index, id] of students.entries()) {
    await database.query('insert into wallet_profiles values ($1, $2)', [id, `wallet-${index}`]);
  }
  async function findPartner(id, topic) {
    await database.query("select set_config('request.jwt.claim.sub', $1, false)", [id || '']);
    return (await database.query('select * from find_study_partner($1, $2)', [topic, 'Student'])).rows[0];
  }
  await assert.rejects(findPartner(students[0], 'Organic Chemistry'), /column reference "topic" is ambiguous/);

  const migration = readFileSync(new URL('../supabase/migrations/20261215000001_fix_study_partner_topic_ambiguity.sql', import.meta.url), 'utf8');
  await database.exec(migration);
  await assert.rejects(findPartner(null, 'Chemistry'), /Sign in/);
  await assert.rejects(findPartner(crypto.randomUUID(), 'Chemistry'), /verified Solana wallet/);
  await assert.rejects(findPartner(students[0], ''), /Enter a subject/);

  const waiting = await findPartner(students[0], ' Organic Chemistry ');
  assert.equal(waiting.status, 'waiting');
  assert.equal(waiting.topic, 'Organic Chemistry');
  assert.equal(waiting.thread_id, null);
  assert.equal((await findPartner(students[2], 'Physics')).status, 'waiting');
  const paired = await findPartner(students[1], 'organic chemistry');
  assert.equal(paired.status, 'paired');
  assert.equal(paired.partner_user_id, students[0]);
  assert.equal(paired.partner_wallet_address, 'wallet-0');
  assert.ok(paired.thread_id);

  const existing = await findPartner(students[0], 'Organic Chemistry');
  assert.equal(existing.status, 'paired');
  assert.equal(existing.partner_user_id, students[1]);
  assert.equal(existing.thread_id, paired.thread_id);
  const { rows: requests } = await database.query('select * from study_partner_requests');
  assert.equal(requests.find(row => row.user_id === students[0]).matched_user_id, students[1]);
  assert.equal(requests.find(row => row.user_id === students[1]).matched_user_id, students[0]);
  assert.equal(requests.find(row => row.user_id === students[2]).matched_user_id, null);
  assert.equal((await database.query('select count(*) from dm_threads')).rows[0].count, 1);

  await database.exec(migration);
  assert.equal((await findPartner(students[0], 'Organic Chemistry')).thread_id, paired.thread_id);
});