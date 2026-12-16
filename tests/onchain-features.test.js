import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { ComputeBudgetProgram, Connection, Keypair, SystemInstruction, SystemProgram, Transaction, PublicKey } from '@solana/web3.js';
import { decodeTransferCheckedInstruction, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import bs58 from 'bs58';
import { validateMedia, encodeMedia } from '../shared/chainMedia.js';

const bundle = await build({
  stdin: { contents: `export * from './src/solana/chainDocuments.js'; export * from './src/solana/academicBounties.js'; export * from './src/solana/tutorMetadata.js'; export { getProgram, createOffer, fetchProfiles } from './src/solana/program.js';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', define: { 'import.meta.env': '{}' },
});
const loaded = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), loaded, loaded.exports);
const api = loaded.exports;
const memo = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

function ledger() {
  const connection = new Connection('http://localhost:8899/' + crypto.randomUUID());
  const entries = new Map();
  const accounts = new Map();
  const approvals = { single: 0, batch: 0, sizes: [] };
  let slot = 1;
  let lostResponse = false;
  connection.getLatestBlockhashAndContext = async () => ({ context: { slot }, value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 10000 } });
  connection.getBalance = async () => 1e12;
  connection.getFeeForMessage = async message => ({ value: message.header.numRequiredSignatures * 5000 });
  connection.isBlockhashValid = async () => ({ value: true });
  connection.getBlockHeight = async () => 1;
  connection.getAccountInfo = async address => accounts.get(address.toBase58()) || null;
  connection.getMinimumBalanceForRentExemption = async () => 890880;
  connection.getSignatureStatuses = async signatures => ({ value: signatures.map(signature => entries.has(signature) ? { confirmationStatus: 'finalized', err: entries.get(signature).receipt.err } : null) });
  connection.getSignaturesForAddress = async (address, { before, limit }) => {
    let rows = [...entries.values()].reverse().filter(entry => entry.parsed.transaction.message.accountKeys.some(key => key.pubkey.equals(address)));
    if (before) rows = rows.slice(rows.findIndex(entry => entry.receipt.signature === before) + 1);
    return rows.slice(0, limit).map(entry => entry.receipt);
  };
  connection.getParsedTransaction = async signature => entries.get(signature)?.parsed || null;
  connection.sendRawTransaction = async bytes => {
    assert.ok(bytes.length <= 1232, `Oversized transaction ${bytes.length}`);
    const transaction = Transaction.from(bytes);
    assert.equal(transaction.verifySignatures(), true);
    const signature = bs58.encode(transaction.signature);
    if (entries.has(signature)) return signature;
    const message = transaction.compileMessage();
    const instructions = transaction.instructions.map(instruction => {
      if (instruction.programId.equals(TOKEN_PROGRAM_ID)) {
        const decoded = decodeTransferCheckedInstruction(instruction);
        return { programId: instruction.programId, program: 'spl-token', parsed: { type: 'transferChecked', info: {
          authority: decoded.keys.owner.pubkey.toBase58(), mint: decoded.keys.mint.pubkey.toBase58(), destination: decoded.keys.destination.pubkey.toBase58(),
          tokenAmount: { amount: String(decoded.data.amount), decimals: decoded.data.decimals },
        } } };
      }
      return { programId: instruction.programId, data: bs58.encode(instruction.data) };
    });
    const markers = transaction.instructions.filter(instruction => instruction.programId.equals(SystemProgram.programId) && SystemInstruction.decodeInstructionType(instruction) === 'CreateWithSeed')
      .map(instruction => SystemInstruction.decodeCreateWithSeed(instruction).newAccountPubkey.toBase58());
    const err = markers.some(address => accounts.has(address)) ? { duplicateMarker: true } : null;
    if (!err) markers.forEach(address => accounts.set(address, { data: Buffer.alloc(0) }));
    const receipt = { signature, slot: slot++, blockTime: Math.floor(Date.now() / 1000), err };
    const parsed = { meta: { err }, transaction: { message: { instructions, accountKeys: message.accountKeys.map((pubkey, index) => ({ pubkey, signer: message.isAccountSigner(index) })) } } };
    entries.set(signature, { parsed, receipt, transaction });
    if (lostResponse) { lostResponse = false; throw Error('Response lost after broadcast'); }
    return signature;
  };
  const programFor = (owner = Keypair.generate()) => {
    const wallet = { publicKey: owner.publicKey,
      signTransaction: async transaction => { approvals.single++; transaction.sign(owner); return transaction; },
      signAllTransactions: async transactions => { approvals.batch++; approvals.sizes.push(transactions.length); return transactions.map(transaction => { transaction.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 })); transaction.sign(owner); return Transaction.from(transaction.serialize()); }); },
    };
    return api.getProgram(connection, wallet);
  };
  return { connection, programFor, entries, approvals, accounts, loseNextResponse: () => { lostResponse = true; } };
}

const draft = (changes = {}) => ({ title: 'Build a physics demo', description: 'Explain your experiment.', requirement: 'Submit a demo and describe the result.', reward: '10', sponsorName: 'Sponsor', maxEntries: '2', deadline: new Date(Date.now() + 86400000).toISOString(), paid: false, entryFee: '0.25', nonce: crypto.randomUUID(), ...changes });
async function publish(chain, sponsor, changes = {}) {
  // Seed historical records created before publication required escrow.
  const document = await api.prepareDocument(sponsor.provider.publicKey, 'bounty', api.bountyDraft(draft(changes)));
  await api.writeDocument(sponsor, document, [api.bountyDirectory]);
  return (await api.listBounties(chain.connection))[0];
}

test('large on-chain uploads quote all fees and request exactly one batch approval', async () => {
  const chain = ledger();
  const program = chain.programFor();
  const document = await api.prepareDocument(program.provider.publicKey, 'test-large', { text: 'x'.repeat(105000) });
  const quote = await api.estimateDocumentWrite(chain.connection, document, [api.bountyDirectory]);
  assert.ok(quote.transactions > 219);
  assert.equal(quote.feeLamports, quote.transactions * 5000);
  const progress = [];
  chain.loseNextResponse();
  const signature = await api.writeDocument(program, document, [api.bountyDirectory], { onProgress: value => progress.push(value) });
  assert.equal(chain.approvals.batch, 1);
  assert.equal(chain.approvals.single, 0);
  assert.equal(chain.entries.size, quote.transactions);
  assert.equal(progress.find(value => value.phase === 'approval').feeLamports, quote.feeLamports);
  assert.equal(progress.at(-1).completed, quote.transactions);
  const [stored] = await api.readDocuments(chain.connection, api.bountyDirectory, 'test-large');
  assert.equal(stored.value.text, document.value.text);
  assert.equal(stored.signature, signature);
  assert.equal(await api.writeDocument(program, document, [api.bountyDirectory]), signature);
  assert.equal(chain.approvals.batch, 1, 'Already published uploads must not request another approval');
});

test('small documents fit one transaction and incomplete uploads do not break the public directory', async () => {
  const chain = ledger();
  const program = chain.programFor();
  await api.updateTutorName(program, 'Ada Tutor');
  assert.equal(chain.entries.size, 1);
  assert.equal(chain.approvals.single, 1);
  assert.equal((await api.readTutorNames(chain.connection))[program.provider.publicKey.toBase58()], 'Ada Tutor');
  const document = await api.prepareDocument(program.provider.publicKey, 'test-incomplete', { text: 'x'.repeat(3000) });
  await api.writeDocument(program, document, [api.bountyDirectory]);
  const chunk = [...chain.entries].find(([, entry]) => entry.transaction.instructions.some(instruction => instruction.programId.equals(memo) && instruction.data.toString().includes('"op":"chunk"')));
  chain.entries.delete(chunk[0]);
  assert.deepEqual(await api.readDocuments(chain.connection, api.bountyDirectory, 'test-incomplete'), []);
});

test('free bounty admission respects capacity and only admitted wallets can submit', async () => {
  const chain = ledger();
  const sponsor = chain.programFor();
  const first = chain.programFor();
  const second = chain.programFor();
  const bounty = await publish(chain, sponsor, { maxEntries: '1' });
  await assert.rejects(api.joinBounty(sponsor, bounty), /sponsor/);
  await api.joinBounty(first, bounty);
  await assert.rejects(api.joinBounty(second, bounty), /all entries/);
  await assert.rejects(api.submitBounty(second, bounty, { description: 'Bad entry', files: [] }), /Join this bounty/);
  await api.submitBounty(first, bounty, { description: 'My experiment works', files: [], nonce: 'one' });
  const state = await api.bountyState(chain.connection, bounty);
  assert.equal(state.full, true);
  assert.equal(state.joins.length, 1);
  assert.equal(state.submissions[0].value.description, 'My experiment works');
  assert.equal([...chain.entries.values()].flatMap(entry => entry.parsed.transaction.message.instructions).filter(instruction => instruction.program === 'spl-token').length, 0);
});

test('paid entry and sponsor reward verify exact on-chain transfers and retain the awarded submission', async () => {
  const chain = ledger();
  const sponsor = chain.programFor();
  const entrant = chain.programFor();
  const bounty = await publish(chain, sponsor, { paid: true });
  await assert.rejects(api.payEntry(entrant, bounty), /not admitted/);
  await api.joinBounty(entrant, bounty);
  await assert.rejects(api.submitBounty(entrant, bounty, { description: 'Before payment', files: [] }), /entry fee/);
  await api.payEntry(entrant, bounty);
  await assert.rejects(api.payEntry(entrant, bounty), /already confirmed/);
  await api.submitBounty(entrant, bounty, { description: 'First submission', files: [], nonce: 'first' });
  let state = await api.bountyState(chain.connection, bounty);
  const submission = state.submissions[0];
  await api.awardBounty(sponsor, bounty, submission);
  await assert.rejects(api.submitBounty(entrant, bounty, { description: 'After award', files: [] }), /closed/);
  // A manually signed late update cannot hide an earlier awarded submission.
  const late = await api.prepareDocument(entrant.provider.publicKey, 'bounty-submission', { bountyId: bounty.id, joinId: state.joins[0].id, description: 'Late update', files: [], nonce: 'late' });
  await api.writeDocument(entrant, late, [api.bountyAddress(bounty.id)]);
  state = await api.bountyState(chain.connection, bounty);
  assert.equal(state.closed, true);
  assert.equal(state.award.recipient, entrant.provider.publicKey.toBase58());
  assert.equal(state.submissions[0].id, submission.id);
  await assert.rejects(api.awardBounty(sponsor, bounty, submission), /already has an on-chain receipt/);
  const transfers = [...chain.entries.values()].flatMap(entry => entry.parsed.transaction.message.instructions).filter(instruction => instruction.program === 'spl-token');
  assert.deepEqual(transfers.map(instruction => instruction.parsed.info.tokenAmount.amount), ['250000', '10000000']);
});

test('service descriptions commit with existing create_offer and tutor names overlay existing profiles', async () => {
  const chain = ledger();
  const program = chain.programFor();
  const description = 'I teach calculus with worked examples. '.repeat(50);
  await api.createOffer(program, { topic: 'Calculus', price: 1, scheduledAt: Math.floor(Date.now() / 1000) + 86400, description, profileName: 'Ada' });
  assert.equal(chain.approvals.batch, 1);
  const creation = [...chain.entries.values()].find(entry => entry.transaction.instructions.some(instruction => instruction.programId.equals(program.programId)));
  const instructions = creation.transaction.instructions.filter(instruction => instruction.programId.equals(program.programId)).map(instruction => program.coder.instruction.decode(instruction.data));
  assert.deepEqual(instructions.map(instruction => instruction.name), ['createProfile', 'createOffer']);
  const createInstruction = creation.transaction.instructions.find(instruction => instruction.programId.equals(program.programId) && program.coder.instruction.decode(instruction.data).name === 'createOffer');
  const offer = { address: createInstruction.keys[1].pubkey, tutor: program.provider.publicKey };
  assert.equal(await api.readServiceDescription(chain.connection, offer), description.trim());
  program.account.tutorProfile.all = async () => [{ account: { authority: program.provider.publicKey, name: 'Initial name', sessionsCompleted: 3, ratingCount: 2, totalRating: 9 } }];
  await api.updateTutorName(program, 'Updated tutor');
  assert.equal((await api.fetchProfiles(program))[program.provider.publicKey.toBase58()].name, 'Updated tutor');
});

test('media validates actual content and rejects archive, executable, script, SVG, and spoofed uploads', async () => {
  const png = { name: 'demo.png', type: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+afo0AAAAASUVORK5CYII=' };
  assert.equal(validateMedia(png).type, 'image/png');
  for (const [name, type, text] of [['bad.zip', 'application/zip', 'PK'], ['bad.exe', 'application/octet-stream', 'MZ'], ['bad.html', 'text/html', '<script>alert(1)</script>'], ['bad.svg', 'image/svg+xml', '<svg/>'], ['fake.png', 'image/png', 'PK archive']]) {
    assert.throws(() => validateMedia({ name, type, base64: Buffer.from(text).toString('base64') }));
  }
  await assert.rejects(encodeMedia({ size: 3 * 1024 * 1024 }), /up to 2 MB/);
  const chain = ledger();
  const sponsor = chain.programFor();
  const malicious = await api.prepareDocument(sponsor.provider.publicKey, 'bounty', { ...api.bountyDraft(draft()), sponsorName: { invalid: true } });
  await api.writeDocument(sponsor, malicious, [api.bountyDirectory]);
  assert.deepEqual(await api.listBounties(chain.connection), []);
});


test('uploads reject modified content and insufficient aggregate fees before broadcasting', async () => {
  const chain = ledger();
  const program = chain.programFor();
  const document = await api.prepareDocument(program.provider.publicKey, 'test-content', { text: 'x'.repeat(2000) });
  const original = program.provider.wallet.signAllTransactions;
  program.provider.wallet.signAllTransactions = async transactions => {
    transactions[0].instructions.at(-1).data = Buffer.from('Altered content');
    return original(transactions);
  };
  await assert.rejects(api.writeDocument(program, document, [api.bountyDirectory]), /does not match/);
  assert.equal(chain.entries.size, 0);
  program.provider.wallet.signAllTransactions = original;
  chain.connection.getBalance = async () => 0;
  await assert.rejects(api.writeDocument(program, document, [api.bountyDirectory]), /complete upload/);
  assert.equal(chain.entries.size, 0);
  assert.equal(chain.approvals.batch, 1);
});


test('new bounty publication rejects unfunded promises before any wallet approval', async () => {
  const chain = ledger();
  const sponsor = chain.programFor();
  await assert.rejects(api.publishBounty(sponsor, draft()), error => error.code === 'BOUNTY_ESCROW_UPGRADE_REQUIRED');
  assert.equal(chain.entries.size, 0);
  assert.equal(chain.approvals.single + chain.approvals.batch, 0);
  const ranked = api.bountyDraft(draft({ prizes: [{ mode: 'single', from: '1', amount: '10' }, { mode: 'range', from: '2', to: '10', amount: '5' }], maxEntries: '100' }));
  assert.equal(ranked.reward, 55000000);
  assert.equal(ranked.prizes.length, 2);
});

test('creator scoring writes signed on-chain snapshots and freezes revisions after 20 hours', async t => {
  let clock = Math.floor(Date.now() / 1000);
  t.mock.method(Date, 'now', () => clock * 1000);
  const chain = ledger();
  const sponsor = chain.programFor();
  const entrant = chain.programFor();
  const bounty = await publish(chain, sponsor);
  await api.joinBounty(entrant, bounty);
  await api.submitBounty(entrant, bounty, { description: 'My completed experiment', files: [], nonce: 'submission' });
  const submission = (await api.bountyState(chain.connection, bounty)).submissions[0];
  const rows = [{ wallet: submission.actor, submissionId: submission.id, score: 87.5, disqualified: false, reason: '' }];
  await assert.rejects(api.publishBountyScores(entrant, bounty, rows), /Only the creator/);
  await assert.rejects(api.publishBountyScores(sponsor, bounty, rows), /deadline/);
  clock = bounty.value.deadline + 10;
  await api.publishBountyScores(sponsor, bounty, rows);
  let state = await api.bountyState(chain.connection, bounty);
  assert.equal(state.phase, 'review');
  assert.equal(state.leaderboard[0].score, 87.5);
  const reviewEndsAt = state.reviewEndsAt;
  const approvals = chain.approvals.single + chain.approvals.batch;
  await api.publishBountyScores(sponsor, bounty, rows);
  assert.equal(chain.approvals.single + chain.approvals.batch, approvals);
  // A deliberate revision references the previous snapshot and keeps its original clock.
  clock += 60;
  await api.publishBountyScores(sponsor, bounty, [{ ...rows[0], score: 94 }]);
  state = await api.bountyState(chain.connection, bounty);
  assert.equal(state.reviewEndsAt, reviewEndsAt);
  assert.equal(state.leaderboard[0].score, 94);
  await assert.rejects(api.awardBounty(sponsor, bounty, submission), /ranked scoreboard/);
  clock = reviewEndsAt;
  await assert.rejects(api.publishBountyScores(sponsor, bounty, rows), /final/);
  state = await api.bountyState(chain.connection, bounty);
  assert.equal(state.phase, 'final');
  assert.equal(state.leaderboard[0].prize, bounty.value.reward);
});


test('prize budget reads exact token balances and propagates RPC failures', async () => {
  const chain = ledger();
  const wallet = chain.programFor().provider.publicKey;
  assert.equal(await api.bountyWalletBalance(chain.connection, wallet), 0);
  chain.connection.getAccountInfo = async () => ({ data: Buffer.alloc(0) });
  chain.connection.getTokenAccountBalance = async () => ({ value: { amount: '55000001', decimals: 6 } });
  assert.equal(await api.bountyWalletBalance(chain.connection, wallet), 55000001);
  chain.connection.getTokenAccountBalance = async () => { throw Error('RPC unavailable'); };
  await assert.rejects(api.bountyWalletBalance(chain.connection, wallet), /RPC unavailable/);
});
