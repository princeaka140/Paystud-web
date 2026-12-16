import { rewardMicros } from './academicBounties.js';

export const BOUNTY_REVIEW_SECONDS = 20 * 60 * 60;
export const MAX_BOUNTY_ENTRIES = 10000;
const MAX_POOL_MICROS = 1000000000000;
const compareText = (a, b) => a === b ? 0 : a < b ? -1 : 1;

export function ordinal(place) {
  const remainder = place % 100;
  const suffix = remainder >= 11 && remainder <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[place % 10] || 'th');
  return `${place}${suffix}`;
}

export function validatePrizePlan(prizes, maxEntries) {
  if (!Array.isArray(prizes) || !prizes.length || prizes.length > 100) throw Error('Add between 1 and 100 prize tiers.');
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > MAX_BOUNTY_ENTRIES) throw Error('Set a valid entry limit first.');
  const sorted = prizes.map(tier => ({ from: tier.from, to: tier.to, amount: tier.amount })).sort((a, b) => a.from - b.from);
  let total = 0;
  let previous = 0;
  for (const tier of sorted) {
    if (!Number.isSafeInteger(tier.from) || !Number.isSafeInteger(tier.to) || tier.from < 1 || tier.to < tier.from || tier.to > maxEntries) throw Error('Prize positions must fit within the entry limit.');
    if (tier.from <= previous) throw Error('Prize tiers overlap. Give each position one prize.');
    if (!Number.isSafeInteger(tier.amount) || tier.amount < 1 || tier.amount > MAX_POOL_MICROS) throw Error('Enter a valid USDC prize for each position.');
    total += (tier.to - tier.from + 1) * tier.amount;
    if (!Number.isSafeInteger(total) || total > MAX_POOL_MICROS) throw Error('The total prize pool must be within 1,000,000 USDC.');
    previous = tier.to;
  }
  return { prizes: sorted, total, winners: sorted.reduce((sum, tier) => sum + tier.to - tier.from + 1, 0) };
}

export function draftPrizePlan(rows, maxEntries) {
  return validatePrizePlan(rows.map(row => ({ from: Number(row.from), to: row.mode === 'range' ? Number(row.to) : Number(row.from), amount: rewardMicros(row.amount) })), Number(maxEntries));
}

export function bountyPrizePlan(value) {
  const plan = validatePrizePlan(value.prizes ?? [{ from: 1, to: 1, amount: value.reward }], value.maxEntries);
  if (plan.total !== value.reward) throw Error('The prize tiers do not match the total reward.');
  return plan;
}

export function prizeAt(prizes, rank) {
  return prizes.find(tier => rank >= tier.from && rank <= tier.to)?.amount || 0;
}

export function validateScores(rows, submissions) {
  if (!Array.isArray(rows) || !submissions.length || rows.length !== submissions.length) throw Error('Score or disqualify every submitted wallet.');
  const byWallet = new Map(submissions.map(submission => [submission.actor, submission]));
  const seen = new Set();
  return rows.map(row => {
    if (!row || typeof row !== 'object') throw Error('Add a valid score for each wallet.');
    const submission = byWallet.get(row.wallet);
    if (!submission || submission.id !== row.submissionId || seen.has(row.wallet)) throw Error('Submissions changed. Refresh the scoring board.');
    if (typeof row.disqualified !== 'boolean') throw Error('Choose an eligibility status for every wallet.');
    const reason = typeof row.reason === 'string' ? row.reason.trim() : '';
    if (reason.length > 1000) throw Error('Keep disqualification reasons within 1,000 characters.');
    if (typeof row.score !== 'number' || !Number.isFinite(row.score) || row.score < 0 || row.score > 1000000000) throw Error('Enter a score between 0 and 1,000,000,000 for every eligible wallet.');
    seen.add(row.wallet);
    return { wallet: row.wallet, submissionId: row.submissionId, score: row.disqualified ? 0 : row.score, disqualified: row.disqualified, reason };
  }).sort((a, b) => compareText(a.wallet, b.wallet));
}

export function rankScores(scores, submissions, prizes) {
  const byWallet = new Map(submissions.map(submission => [submission.actor, submission]));
  const eligible = scores.filter(row => !row.disqualified).sort((a, b) => b.score - a.score || byWallet.get(a.wallet).slot - byWallet.get(b.wallet).slot || compareText(a.wallet, b.wallet));
  const ranked = eligible.map((row, index) => ({ ...row, rank: index + 1, prize: prizeAt(prizes, index + 1) }));
  return [...ranked, ...scores.filter(row => row.disqualified).sort((a, b) => compareText(a.wallet, b.wallet)).map(row => ({ ...row, rank: null, prize: 0 }))];
}

export function bountyRanking(bounty, submissions, records, now = Date.now() / 1000) {
  const { prizes } = bountyPrizePlan(bounty.value);
  const events = records.filter(record => record.kind === 'bounty-scores' && record.actor === bounty.actor && record.value?.bountyId === bounty.id && Number.isSafeInteger(record.blockTime) && record.blockTime >= bounty.value.deadline)
    .sort((a, b) => a.slot - b.slot || compareText(a.signature, b.signature));
  let scoreboard = null;
  let reviewEndsAt = null;
  let scores = [];
  for (const event of events) {
    if (event.value.previous !== (scoreboard?.id || null) || (reviewEndsAt !== null && event.blockTime >= reviewEndsAt)) continue;
    try {
      const validated = validateScores(event.value.scores, submissions);
      scores = validated;
      scoreboard = event;
      reviewEndsAt ??= event.blockTime + BOUNTY_REVIEW_SECONDS;
    } catch { /* Signed public records still require complete, valid scores. */ }
  }
  const ended = now >= bounty.value.deadline;
  const phase = !ended ? 'open' : !scoreboard ? 'scoring' : now < reviewEndsAt ? 'review' : 'final';
  return { scoreboard, reviewEndsAt, phase, leaderboard: rankScores(scores, submissions, prizes) };
}

export const BOUNTY_CANCELLATION_SECONDS = 10 * 24 * 60 * 60;

export function bountyCancellation(bounty, state, now = Date.now() / 1000) {
  const capacity = bounty.value.maxEntries;
  const entries = state.joins.length;
  const submissions = state.submissions.length;
  const createdAt = bounty.blockTime;
  const validCounts = Number.isSafeInteger(capacity) && capacity > 0 &&
    entries <= capacity && submissions <= entries;
  const knownAge = Number.isSafeInteger(createdAt) && createdAt > 0 &&
    Number.isFinite(now) && now >= createdAt;
  const entriesBelowLimit = validCounts && entries * 100 < capacity * 40;
  const submissionsBelowLimit = validCounts && (entries === 0 ? submissions === 0 : submissions * 100 < entries * 30);
  const withinTenDays = knownAge && now - createdAt < BOUNTY_CANCELLATION_SECONDS;
  const eligible = !state.closed && !state.award && entriesBelowLimit && submissionsBelowLimit && withinTenDays;
  return {
    eligible,
    entries,
    submissions,
    capacity,
    entriesBelowLimit,
    submissionsBelowLimit,
    withinTenDays,
    knownAge,
    closesAt: knownAge ? createdAt + BOUNTY_CANCELLATION_SECONDS : null,
    entryPercent: entries / capacity * 100,
    submissionPercent: entries ? submissions / entries * 100 : 0,
  };
}
