import test from 'node:test';
import assert from 'node:assert/strict';
import { BOUNTY_REVIEW_SECONDS, bountyPrizePlan, bountyRanking, draftPrizePlan, ordinal, validatePrizePlan, validateScores } from '../shared/bountyRanking.js';

const tiers = [{ from: 1, to: 1, amount: 10000000 }, { from: 2, to: 10, amount: 5000000 }];
const bounty = { id: 'campaign', actor: 'creator', value: { reward: 55000000, prizes: tiers, maxEntries: 100, deadline: 1000 } };
const submissions = [{ id: 'a', actor: 'alice', slot: 10 }, { id: 'b', actor: 'bob', slot: 11 }, { id: 'c', actor: 'carol', slot: 12 }];
const scores = [{ wallet: 'alice', submissionId: 'a', score: 60, disqualified: false, reason: '' }, { wallet: 'bob', submissionId: 'b', score: 90, disqualified: false, reason: '' }, { wallet: 'carol', submissionId: 'c', score: 60, disqualified: false, reason: '' }];
const event = (id, time, rows = scores, previous = null, actor = 'creator') => ({ kind: 'bounty-scores', id, actor, slot: time, signature: id, blockTime: time, value: { bountyId: 'campaign', previous, scores: rows } });

test('prize ranges charge per winning position with exact micro-USDC totals', () => {
  const plan = draftPrizePlan([{ mode: 'single', from: '1', amount: '10' }, { mode: 'range', from: '2', to: '10', amount: '5' }], 100);
  assert.equal(plan.total, 55000000);
  assert.equal(plan.winners, 10);
  assert.deepEqual(plan.prizes, tiers);
  assert.equal(draftPrizePlan([{ mode: 'range', from: '50', to: '100', amount: '0.000001' }], 100).total, 51);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 20, 21, 100].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '20th', '21st', '100th']);
});

test('invalid tiers, overlaps, excess totals, and forged pool values are rejected', () => {
  for (const invalid of [[], [{ from: 0, to: 1, amount: 1 }], [{ from: 2, to: 1, amount: 1 }], [{ from: 1, to: 101, amount: 1 }], [{ from: 1, to: 2, amount: 0 }], [{ from: 1, to: 1.5, amount: 1 }], [{ from: 1, to: 1, amount: NaN }], [{ from: 1, to: 100, amount: 1000000000000 }], [{ from: 1, to: 2, amount: 1 }, { from: 2, to: 3, amount: 2 }]]) assert.throws(() => validatePrizePlan(invalid, 100));
  assert.throws(() => bountyPrizePlan({ ...bounty.value, reward: 1 }), /do not match/);
  assert.throws(() => draftPrizePlan([{ mode: 'single', from: '1', amount: '0.0000001' }], 100));
  assert.deepEqual(bountyPrizePlan({ reward: 10000000, maxEntries: 10 }).prizes, [{ from: 1, to: 1, amount: 10000000 }]);
});

test('scores must cover the current submissions with unique wallets and valid disqualifications', () => {
  assert.equal(validateScores(scores, submissions).length, 3);
  const invalidRows = [scores.slice(0, 2), [...scores.slice(0, 2), scores[0]], scores.map((row, i) => i ? row : { ...row, submissionId: 'old' }), scores.map((row, i) => i ? row : { ...row, score: Infinity }), scores.map((row, i) => i ? row : { ...row, score: -1 }), scores.map((row, i) => i ? row : { ...row, disqualified: 'yes' })];
  for (const invalid of invalidRows) assert.throws(() => validateScores(invalid, submissions));
});

test('only creator scores after the deadline establish the 20-hour review window', () => {
  const records = [event('early', 999), event('forged', 1000, scores, null, 'attacker'), event('valid', 1100)];
  const state = bountyRanking(bounty, submissions, records, 1101);
  assert.equal(state.scoreboard.id, 'valid');
  assert.equal(state.phase, 'review');
  assert.equal(state.reviewEndsAt, 1100 + BOUNTY_REVIEW_SECONDS);
  assert.deepEqual(state.leaderboard.map(row => [row.wallet, row.rank, row.prize]), [['bob', 1, 10000000], ['alice', 2, 5000000], ['carol', 3, 5000000]]);
  assert.equal(bountyRanking(bounty, submissions, [], 999).phase, 'open');
  assert.equal(bountyRanking(bounty, submissions, [], 1000).phase, 'scoring');
});

test('review edits change rankings and disqualifications without extending the deadline', () => {
  const revised = scores.map(row => row.wallet === 'bob' ? { ...row, disqualified: true, reason: 'Copied work' } : row);
  const records = [event('initial', 1100), event('revision', 1200, revised, 'initial')];
  const state = bountyRanking(bounty, submissions, records, 1300);
  assert.equal(state.scoreboard.id, 'revision');
  assert.equal(state.reviewEndsAt, 1100 + BOUNTY_REVIEW_SECONDS);
  assert.deepEqual(state.leaderboard.map(row => [row.wallet, row.rank, row.prize]), [['alice', 1, 10000000], ['carol', 2, 5000000], ['bob', null, 0]]);
  assert.equal(state.leaderboard[2].reason, 'Copied work');
});

test('stale branches, incomplete scores, and edits at or beyond the review deadline are ignored', () => {
  const lockTime = 1100 + BOUNTY_REVIEW_SECONDS;
  const records = [event('initial', 1100), event('incomplete', 1150, scores.slice(1), 'initial'), event('valid', 1200, scores, 'initial'), event('stale', 1250, scores, 'initial'), event('locked', lockTime, scores, 'valid'), event('late', lockTime + 1, scores, 'valid')];
  const state = bountyRanking(bounty, submissions, records, lockTime);
  assert.equal(state.phase, 'final');
  assert.equal(state.scoreboard.id, 'valid');
  assert.equal(state.reviewEndsAt, lockTime);
});

test('every disqualified submission receives zero prize and no ranking position', () => {
  const rows = scores.map(row => ({ ...row, disqualified: true, reason: 'Requirement was not met' }));
  const result = bountyRanking(bounty, submissions, [event('scores', 1100, rows)], 1200);
  assert.ok(result.leaderboard.every(row => row.rank === null && row.prize === 0));
});


test('ties in the same slot use deterministic wallet ordering and empty disqualification reasons are accepted', () => {
  const tiedSubmissions = [{ actor: 'Zwallet', id: 'z', slot: 1 }, { actor: 'awallet', id: 'a', slot: 1 }];
  const tiedScores = tiedSubmissions.map(row => ({ wallet: row.actor, submissionId: row.id, score: 50, disqualified: false, reason: '' }));
  const state = bountyRanking(bounty, tiedSubmissions, [event('tie', 1100, tiedScores)], 1200);
  assert.deepEqual(state.leaderboard.map(row => row.wallet), ['Zwallet', 'awallet']);
  assert.equal(validateScores([{ ...scores[0], disqualified: true }, ...scores.slice(1)], submissions)[0].score, 0);
});
