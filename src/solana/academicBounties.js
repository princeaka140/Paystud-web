import { rewardMicros } from '../../shared/academicBounties.js';
import { bountyCancellation, bountyPrizePlan, bountyRanking, draftPrizePlan, validateScores } from '../../shared/bountyRanking.js';
import { validateMedia } from '../../shared/chainMedia.js';
import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PAYMENT_MINT, PROGRAM_ID, TOKEN_DECIMALS, TOKEN_SYMBOL } from './config.js';
import { bountyEscrowOffer, bountyEscrowRequest, buildBountyFunding, escrowTokenAccount, inspectBountyEscrow } from './bountyEscrow.js';
import { vaultPda } from './escrowAccounts.js';
import { bountyAddress, bountyDirectory, prepareDocument, readDocuments, writeDocument, estimateDocumentWrite } from './chainDocuments.js';

const string = (value, maximum, label) => {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result || result.length > maximum) throw Error(`Add ${label} within ${maximum} characters.`);
  return result;
};
const order = (a, b) => a.slot - b.slot || a.signature.localeCompare(b.signature);
const ownerKey = value => new PublicKey(value);
const REFUND_DISCRIMINATOR = Buffer.from([2, 96, 183, 251, 63, 208, 46, 46]);
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const BOUNTY_ESCROW_NOTICE = 'Your full prize pool is locked in PayStud escrow when you publish. The bounty coordinator releases prizes after the 20-hour score review.';
const validId = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function bountyDraft(draft) {
  const maxEntries = Number(draft.maxEntries);
  const deadline = Math.floor(new Date(draft.deadline).getTime() / 1000);
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 10000) throw Error('Set an entry limit between 1 and 10,000.');
  if (!Number.isSafeInteger(deadline) || deadline <= Date.now() / 1000 + 300) throw Error('Choose a deadline at least five minutes from now.');
  if (TOKEN_DECIMALS !== 6 || TOKEN_SYMBOL !== 'USDC') throw Error('Academic bounties require devnet USDC.');
  const plan = draft.prizes ? draftPrizePlan(draft.prizes, maxEntries) : null;
  return {
    ...(plan ? { version: 2, prizes: plan.prizes } : {}),
    title: string(draft.title, 120, 'a bounty title'), description: string(draft.description, 12000, 'the bounty description'),
    requirement: string(draft.requirement, 6000, 'the submission requirements'), reward: plan ? plan.total : rewardMicros(draft.reward),
    maxEntries, deadline, entryFee: draft.paid ? rewardMicros(draft.entryFee) : 0,
    banner: draft.banner ? validateMedia(draft.banner, true) : null,
    sponsorName: string(draft.sponsorName, 64, 'your display name'), nonce: draft.nonce,
  };
}

export function validBounty(record) {
  try {
    const value = record.value;
    bountyPrizePlan(value);
    return record.kind === 'bounty' && string(value.sponsorName, 64, 'sponsor name') && string(value.title, 120, 'title') && string(value.description, 12000, 'description') && string(value.requirement, 6000, 'requirements') &&
      Number.isSafeInteger(value.reward) && value.reward > 0 && value.reward <= 1000000000000 && Number.isSafeInteger(value.maxEntries) && value.maxEntries > 0 && value.maxEntries <= 10000 &&
      Number.isSafeInteger(value.entryFee) && value.entryFee >= 0 && value.entryFee <= 1000000000000 && Number.isSafeInteger(value.deadline) && (!value.banner || validateMedia(value.banner, true));
  } catch { return false; }
}

export async function listBounties(connection) {
  return (await readDocuments(connection, bountyDirectory, 'bounty')).filter(validBounty).sort((a, b) => -order(a, b));
}

export function paymentInstructions(wallet, recipient, amount) {
  const target = ownerKey(recipient);
  const destination = getAssociatedTokenAddressSync(PAYMENT_MINT, target);
  return [
    createAssociatedTokenAccountIdempotentInstruction(wallet, destination, target, PAYMENT_MINT),
    createTransferCheckedInstruction(getAssociatedTokenAddressSync(PAYMENT_MINT, wallet), PAYMENT_MINT, destination, wallet, BigInt(amount), TOKEN_DECIMALS),
  ];
}


async function paymentMarker(connection, wallet, reference) {
  const seed = reference.slice(0, 32);
  const address = await PublicKey.createWithSeed(wallet, seed, SystemProgram.programId);
  if (await connection.getAccountInfo(address, 'finalized')) throw Error('This payment already has an on-chain receipt. Refresh the bounty before paying again.');
  return SystemProgram.createAccountWithSeed({ fromPubkey: wallet, basePubkey: wallet, seed, newAccountPubkey: address,
    lamports: await connection.getMinimumBalanceForRentExemption(0), space: 0, programId: SystemProgram.programId });
}

async function verifiedPayment(connection, event, recipient, amount) {
  const transaction = await connection.getParsedTransaction(event.signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
  if (!transaction || transaction.meta?.err) return false;
  const destination = getAssociatedTokenAddressSync(PAYMENT_MINT, ownerKey(recipient)).toBase58();
  return transaction.transaction.message.instructions.some(instruction => {
    const parsed = instruction.parsed;
    const info = parsed?.info;
    return instruction.program === 'spl-token' && parsed.type === 'transferChecked' && info.authority === event.actor && info.mint === PAYMENT_MINT.toBase58() &&
      info.destination === destination && info.tokenAmount?.amount === String(amount) && info.tokenAmount?.decimals === TOKEN_DECIMALS;
  });
}

async function verifiedCancellation(connection, event, bounty) {
  const transaction = event.transaction;
  if (!transaction || transaction.meta?.err || !bounty.value.escrow) return false;
  const escrow = bounty.value.escrow;
  const offer = bountyEscrowOffer(escrow).toBase58();
  const vault = vaultPda(new PublicKey(offer)).toBase58();
  const coordinatorToken = escrowTokenAccount(escrow.mint, escrow.coordinator).toBase58();
  const sponsorToken = escrowTokenAccount(escrow.mint, bounty.actor).toBase58();
  let refundFound = false;
  let transferFound = false;
  for (const instruction of transaction.transaction.message.instructions) {
    const programId = instruction.programId?.toBase58?.() || instruction.programId;
    if (programId === PROGRAM_ID.toBase58() && typeof instruction.data === 'string') {
      const data = bs58.decode(instruction.data);
      const accounts = (instruction.accounts || []).map(account => account.toBase58?.() || account);
      refundFound ||= data.subarray(0, 8).equals(REFUND_DISCRIMINATOR) &&
        accounts[0] === escrow.tutor && accounts[1] === offer && accounts[2] === vault &&
        accounts[3] === escrow.tutor && accounts[4] === coordinatorToken;
    }
    const info = instruction.parsed?.info;
    if (instruction.program === 'spl-token' && instruction.parsed?.type === 'transferChecked' && info) {
      transferFound ||= info.authority === escrow.coordinator && info.source === coordinatorToken &&
        info.destination === sponsorToken && info.mint === escrow.mint &&
        info.tokenAmount?.amount === String(bounty.value.reward) && info.tokenAmount?.decimals === TOKEN_DECIMALS;
    }
  }
  return refundFound && transferFound;
}

export async function bountyState(connection, bounty) {
  const records = (await readDocuments(connection, bountyAddress(bounty.id)))
    .filter(record => record.value?.bountyId === bounty.id && order(record, bounty) > 0).sort(order);
  const joins = [];
  const paid = new Map();
  const submissionsByWallet = new Map();
  const allSubmissions = new Map();
  let award = null;
  let closed = false;
  let cancellation = null;
  let settlement = null;
  for (const event of records) {
    if (closed) continue;
    if (event.kind === 'bounty-settlement' && bounty.value.escrow && event.actor === bounty.value.escrow.coordinator && event.value.scoreboardId) {
      settlement = event;
      closed = true;
      continue;
    }
    if (event.kind === 'bounty-award' && event.actor === bounty.actor && !award) {
      const submission = allSubmissions.get(event.value.submissionId);
      if (submission && await verifiedPayment(connection, event, submission.actor, bounty.value.reward)) {
        award = { ...event, recipient: submission.actor };
        closed = true;
      }
      continue;
    }
    if (event.kind === 'bounty-close' && event.actor === bounty.actor) {
      const eligibility = bountyCancellation(bounty, {
        joins, submissions: [...submissionsByWallet.values()], closed, award,
      }, event.blockTime ?? NaN);
      if (eligibility.eligible && await verifiedCancellation(connection, event, bounty)) {
        cancellation = event;
        closed = true;
      }
      continue;
    }
    if (closed || !event.blockTime || event.blockTime >= bounty.value.deadline) continue;
    if (event.kind === 'bounty-join') {
      if (event.actor !== bounty.actor && joins.length < bounty.value.maxEntries && !joins.some(join => join.actor === event.actor)) joins.push(event);
      continue;
    }
    const join = joins.find(item => item.id === event.value.joinId && item.actor === event.actor);
    if (!join) continue;
    if (event.kind === 'bounty-fee' && bounty.value.entryFee > 0 && !paid.has(join.id)) {
      if (await verifiedPayment(connection, event, bounty.actor, bounty.value.entryFee)) paid.set(join.id, event);
      continue;
    }
    if (event.kind !== 'bounty-submission' || (bounty.value.entryFee > 0 && !paid.has(join.id))) continue;
    try {
      string(event.value.description, 12000, 'your submission description');
      if (!Array.isArray(event.value.files) || event.value.files.length > 4) continue;
      event.value.files.forEach(file => validateMedia(file));
      allSubmissions.set(event.id, event);
      submissionsByWallet.set(event.actor, event);
    } catch { /* Ignore unsupported public attachments. */ }
  }
  const submissions = [...submissionsByWallet.values()];
  return { joins, paid, submissions, award, closed, cancellation, settlement, full: joins.length >= bounty.value.maxEntries, ...bountyRanking(bounty, submissions, records) };
}

export async function publishBounty(program, draft, options) {
  const value = bountyDraft(draft);
  if (await bountyWalletBalance(program.provider.connection, program.provider.publicKey) < value.reward) throw Error('Your wallet cannot cover the complete prize pool.');
  const { escrow } = await bountyEscrowRequest('prepare', { actor: program.provider.publicKey.toBase58(), nonce: value.nonce });
  if (escrow.mint !== PAYMENT_MINT.toBase58()) throw Error('The bounty escrow uses a different payment token.');
  value.escrow = escrow;
  const funding = await buildBountyFunding(program, program.provider.publicKey, value);
  value.settlementReserveLamports = funding.reserveLamports || 0;
  const document = await prepareDocument(program.provider.publicKey, 'bounty', value);
  return writeDocument(program, document, [bountyDirectory], {
    ...options, preTransactions: funding.transactions, requiredLamports: funding.requiredLamports,
    beforeCommit: async () => {
      const address = bountyEscrowOffer(value.escrow);
      const existing = await program.provider.connection.getAccountInfo(address, 'finalized');
      if (existing) await inspectBountyEscrow(program.provider.connection, program, { value });
      else if (Date.now() / 1000 >= value.deadline) throw Error('The deadline passed before the escrow could be funded. Choose a later deadline.');
    },
    afterFunding: async () => { await inspectBountyEscrow(program.provider.connection, program, { value }); },
    coSign: async (transactions, tasks) => {
      const fundingCount = funding.transactions.length;
      if (!fundingCount) return transactions;
      const result = await bountyEscrowRequest('cosign', {
        actor: document.actor, value,
        transactions: transactions.slice(0, fundingCount).map(transaction => transaction.serialize({ requireAllSignatures: false }).toString('base64')),
      });
      if (result.transactions.length !== fundingCount) throw Error('The escrow signature batch is incomplete.');
      const signed = [...transactions];
      result.transactions.forEach((encoded, index) => { signed[index] = Transaction.from(Buffer.from(encoded, 'base64')); });
      return signed;
    },
  });
}

export async function bountyWalletBalance(connection, wallet) {
  const account = getAssociatedTokenAddressSync(PAYMENT_MINT, ownerKey(wallet));
  if (!await connection.getAccountInfo(account, 'confirmed')) return 0;
  const balance = await connection.getTokenAccountBalance(account, 'confirmed');
  if (balance.value.decimals !== TOKEN_DECIMALS) throw Error('The wallet token account has unexpected decimals.');
  const micros = Number(balance.value.amount);
  if (!Number.isSafeInteger(micros) || micros < 0) throw Error('The wallet balance could not be read exactly.');
  return micros;
}

export async function publishBountyScores(program, bounty, rows, options) {
  if (program.provider.publicKey.toBase58() !== bounty.actor) throw Error('Only the creator can score this bounty.');
  const connection = program.provider.connection;
  const state = await bountyState(connection, bounty);
  if (Date.now() / 1000 < bounty.value.deadline) throw Error('Scoring opens after the campaign deadline.');
  if (state.closed || state.phase === 'final') throw Error('This scoreboard is final.');
  const scores = validateScores(rows, state.submissions);
  if (state.scoreboard && JSON.stringify(scores) === JSON.stringify(validateScores(state.scoreboard.value.scores, state.submissions))) return state.scoreboard.signature;
  const previous = state.scoreboard?.id || null;
  const document = await prepareDocument(bounty.actor, 'bounty-scores', { bountyId: bounty.id, previous, scores });
  return writeDocument(program, document, [bountyAddress(bounty.id)], { ...options, beforeCommit: async () => {
    const latest = await bountyState(connection, bounty);
    if (latest.closed || latest.phase === 'final') throw Error('The review window has ended. Scores are final.');
    if ((latest.scoreboard?.id || null) !== previous) throw Error('The scoreboard changed. Refresh before saving your scores.');
    validateScores(scores, latest.submissions);
  } });
}

export async function joinBounty(program, bounty, options) {
  const connection = program.provider.connection;
  const wallet = program.provider.publicKey.toBase58();
  if (wallet === bounty.actor) throw Error('The sponsor cannot join their own bounty.');
  const check = async () => {
    const state = await bountyState(connection, bounty);
    const joined = state.joins.find(record => record.actor === wallet);
    if (!joined && (state.closed || state.full || Date.now() / 1000 >= bounty.value.deadline)) throw Error('This bounty is closed or all entries are taken.');
    return joined;
  };
  const existing = await check();
  if (existing) return existing.signature;
  const document = await prepareDocument(wallet, 'bounty-join', { bountyId: bounty.id });
  return writeDocument(program, document, [bountyAddress(bounty.id)], { ...options, beforeCommit: check });
}

export async function payEntry(program, bounty, options) {
  const wallet = program.provider.publicKey.toBase58();
  const check = async () => {
    const state = await bountyState(program.provider.connection, bounty);
    const join = state.joins.find(record => record.actor === wallet);
    if (!join) throw Error('This entry was not admitted. No entry fee has been charged.');
    if (state.closed || Date.now() / 1000 >= bounty.value.deadline) throw Error('This bounty has closed.');
    if (state.paid.has(join.id)) throw Error('Your entry fee is already confirmed. Refresh the bounty.');
    return join;
  };
  if (!bounty.value.entryFee) throw Error('This bounty has free entry.');
  const join = await check();
  const document = await prepareDocument(wallet, 'bounty-fee', { bountyId: bounty.id, joinId: join.id });
  return writeDocument(program, document, [bountyAddress(bounty.id)], { ...options, beforeCommit: check, instructions: [await paymentMarker(program.provider.connection, program.provider.publicKey, join.id), ...paymentInstructions(program.provider.publicKey, bounty.actor, bounty.value.entryFee)] });
}

export async function submitBounty(program, bounty, draft, options) {
  const wallet = program.provider.publicKey.toBase58();
  const state = await bountyState(program.provider.connection, bounty);
  const join = state.joins.find(record => record.actor === wallet);
  if (!join || (bounty.value.entryFee && !state.paid.has(join.id))) throw Error('Join this bounty and complete its entry fee before submitting.');
  const value = { bountyId: bounty.id, joinId: join.id, description: string(draft.description, 12000, 'your submission description'), files: draft.files.map(file => validateMedia(file)), nonce: draft.nonce };
  if (value.files.length > 4) throw Error('Attach up to four images or video demos.');
  const document = await prepareDocument(wallet, 'bounty-submission', value);
  return writeDocument(program, document, [bountyAddress(bounty.id)], { ...options, beforeCommit: async () => {
    const latest = await bountyState(program.provider.connection, bounty);
    if (latest.closed || Date.now() / 1000 >= bounty.value.deadline) throw Error('This bounty is closed for submissions.');
  } });
}

async function cancellationInstructions(program, bounty) {
  const escrow = bounty.value.escrow;
  if (!escrow) throw Error('This legacy bounty has no funded escrow to refund.');
  const sponsor = program.provider.publicKey;
  const tutor = ownerKey(escrow.tutor);
  const coordinator = ownerKey(escrow.coordinator);
  const mint = ownerKey(escrow.mint);
  const offer = bountyEscrowOffer(escrow);
  const coordinatorToken = escrowTokenAccount(mint, coordinator);
  const sponsorToken = escrowTokenAccount(mint, sponsor);
  return [
    await program.methods.refund().accounts({
      caller: tutor, offer, vault: vaultPda(offer), tutor,
      studentToken: coordinatorToken, tokenProgram: TOKEN_PROGRAM_ID,
    }).instruction(),
    createAssociatedTokenAccountIdempotentInstruction(sponsor, sponsorToken, sponsor, mint),
    createTransferCheckedInstruction(coordinatorToken, mint, sponsorToken, coordinator, BigInt(bounty.value.reward), TOKEN_DECIMALS),
  ];
}

export async function awardBounty(program, bounty, submission, options) {
  if (bounty.value.prizes) throw Error('Ranked prize distributions require the bounty escrow upgrade.');
  const current = await bountyState(program.provider.connection, bounty);
  if (current.scoreboard) throw Error('This bounty uses a ranked scoreboard. Its prize distribution requires the bounty escrow upgrade.');
  if (program.provider.publicKey.toBase58() !== bounty.actor || !validId(submission.id)) throw Error('Only the sponsor can award this bounty.');
  const document = await prepareDocument(bounty.actor, 'bounty-award', { bountyId: bounty.id, submissionId: submission.id });
  return writeDocument(program, document, [bountyAddress(bounty.id)], { ...options, instructions: [await paymentMarker(program.provider.connection, program.provider.publicKey, bounty.id), ...paymentInstructions(program.provider.publicKey, submission.actor, bounty.value.reward)], beforeCommit: async () => {
    const latest = await bountyState(program.provider.connection, bounty);
    if (latest.award || !latest.submissions.some(record => record.id === submission.id)) throw Error('Refresh the bounty before paying this reward.');
  } });
}

export async function closeBounty(program, bounty, options) {
  if (program.provider.publicKey.toBase58() !== bounty.actor) throw Error('Only the creator can close this bounty.');
  if (!bounty.value.escrow) throw Error('This historical bounty has no escrow balance to refund.');
  const connection = program.provider.connection;
  const check = async () => {
    const state = await bountyState(connection, bounty);
    if (state.cancellation) return state.cancellation;
    const slot = await connection.getSlot('finalized');
    const timestamp = await connection.getBlockTime(slot);
    if (!Number.isSafeInteger(timestamp)) throw Error('The network time is unavailable. Refresh before closing this bounty.');
    const eligibility = bountyCancellation(bounty, state, timestamp);
    if (!eligibility.eligible) {
      throw Error('Closing requires entries below 40% of capacity, submissions below 30% of joined entries, and a campaign age under 10 days.');
    }
    return null;
  };
  const existing = await check();
  if (existing) return existing.signature;
  const document = await prepareDocument(bounty.actor, 'bounty-close', { bountyId: bounty.id, policy: 2 });
  const instructions = await cancellationInstructions(program, bounty);
  return writeDocument(program, document, [bountyAddress(bounty.id)], {
    ...options,
    instructions,
    beforeCommit: check,
    coSign: async transactions => {
      const result = await bountyEscrowRequest('cosign-cancel', {
        actor: bounty.actor,
        bountyId: bounty.id,
        transaction: transactions[0].serialize({ requireAllSignatures: false }).toString('base64'),
      });
      return [Transaction.from(Buffer.from(result.transaction, 'base64'))];
    },
  });
}

export async function estimateBountyWrite(connection, wallet, kind, value) {
  const document = await prepareDocument(wallet, kind, value);
  const references = kind === 'bounty' ? [bountyDirectory] : [bountyAddress(value.bountyId)];
  return estimateDocumentWrite(connection, document, references);
}
