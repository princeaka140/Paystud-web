import { Program, AnchorProvider } from '@coral-xyz/anchor';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } from '@solana/spl-token';
import { devnetConnection } from './study-ai/payments.js';
import { devnetToken } from '../shared/studyPayment.js';
import { bountyCancellation } from '../shared/bountyRanking.js';
import { buildBountyFunding, bountyEscrowOffer, escrowTokenAccount, inspectBountyEscrow } from '../src/solana/bountyEscrow.js';
import { profilePda, vaultPda } from '../src/solana/escrowAccounts.js';
import { bountyAddress, bountyDirectory, prepareDocument, readDocument, readDocuments, readRecords, referenceInstruction, writeDocument } from '../src/solana/chainDocuments.js';
import { bountyState, validBounty } from '../src/solana/academicBounties.js';

const idl = JSON.parse(readFileSync(new URL('../src/idl/peer_tutor.json', import.meta.url), 'utf8'));
const validNonce = nonce => typeof nonce === 'string' && /^[a-f0-9-]{36}$/i.test(nonce);
const derive = (secret, label) => Keypair.fromSeed(createHmac('sha256', secret).update(label).digest());

export function escrowService(env, connection) {
  const secret = env.BOUNTY_ESCROW_SECRET;
  if (!secret || secret.length < 32) throw Error('Set the server-only BOUNTY_ESCROW_SECRET to enable funded bounties.');
  const token = devnetToken(env);
  if (token.decimals !== 6 || token.symbol !== 'USDC') throw Error('Bounties require six-decimal devnet USDC.');
  const coordinator = derive(secret, 'paystud:bounty-coordinator:v1');
  const wallet = {
    publicKey: coordinator.publicKey,
    signTransaction: async transaction => { transaction.partialSign(coordinator); return transaction; },
    signAllTransactions: async transactions => transactions.map(transaction => { transaction.partialSign(coordinator); return transaction; }),
  };
  const program = new Program(idl, new AnchorProvider(connection, wallet, { commitment: 'finalized', preflightCommitment: 'confirmed' }));
  const terms = (actor, nonce) => {
    new PublicKey(actor);
    if (!validNonce(nonce)) throw Error('Invalid bounty publication nonce.');
    const tutor = derive(secret, `paystud:bounty:v1:${actor}:${nonce}`);
    const gasWallet = derive(secret, `paystud:bounty-gas:v1:${actor}:${nonce}`);
    const escrow = { version: 1, tutor: tutor.publicKey.toBase58(), coordinator: coordinator.publicKey.toBase58(), gasWallet: gasWallet.publicKey.toBase58(), offerId: '1', mint: token.mint };
    escrow.offer = bountyEscrowOffer(escrow).toBase58();
    return { tutor, gasWallet, escrow };
  };
  return { connection, program, coordinator, terms, secret };
}

export async function createEscrowService(env) {
  return escrowService(env, await devnetConnection(env));
}

const instructionFingerprint = instruction => JSON.stringify({
  program: instruction.programId.toBase58(),
  keys: instruction.keys.map(key => key.pubkey.toBase58()),
  data: instruction.data.toString('base64'),
});

// Wallets may add compute-budget instructions and transaction decoding promotes
// signer/writable flags to their message-wide privileges. Compare the compiled
// message after removing wallet-added compute-budget instructions so the check
// remains strict without rejecting a valid Phantom-signed transaction.
function fundingFingerprint(transaction) {
  const normalized = new Transaction({ feePayer: transaction.feePayer, recentBlockhash: transaction.recentBlockhash });
  normalized.add(...transaction.instructions.filter(instruction => !instruction.programId.equals(ComputeBudgetProgram.programId)));
  const message = normalized.compileMessage();
  return JSON.stringify({
    header: message.header,
    accountKeys: message.accountKeys.map(key => key.toBase58()),
    instructions: message.instructions,
  });
}

export async function cosignBountyFunding(service, actor, value, encoded) {
  if (!validBounty({ kind: 'bounty', value })) throw Error('Invalid bounty portfolio.');
  const { tutor, escrow } = service.terms(actor, value.nonce);
  if (JSON.stringify(escrow) !== JSON.stringify(value.escrow)) throw Error('The escrow terms do not match this sponsor.');
  if (value.deadline <= Date.now() / 1000 + 300) throw Error('Choose a future bounty deadline.');
  const expected = await buildBountyFunding(service.program, actor, value);
  if (!Array.isArray(encoded) || encoded.length !== expected.transactions.length || !encoded.length) throw Error('Invalid escrow funding batch.');
  return encoded.map((bytes, index) => {
    if (typeof bytes !== 'string' || bytes.length > 1644) throw Error('Invalid funding transaction.');
    const transaction = Transaction.from(Buffer.from(bytes, 'base64'));
    if (!transaction.feePayer?.equals(new PublicKey(actor)) || !transaction.verifySignatures(false) || !transaction.signatures.find(signature => signature.publicKey.toBase58() === actor)?.signature) throw Error('The sponsor must approve escrow funding.');
    const wanted = expected.transactions[index].transaction;
    wanted.recentBlockhash = transaction.recentBlockhash;
    if (fundingFingerprint(transaction) !== fundingFingerprint(wanted)) throw Error('The escrow funding instructions were changed.');
    for (const signer of [tutor, service.coordinator]) {
      if (transaction.signatures.some(signature => signature.publicKey.equals(signer.publicKey))) transaction.partialSign(signer);
    }
    if (!transaction.verifySignatures()) throw Error('The funding transaction has missing signatures.');
    return transaction.serialize().toString('base64');
  });
}

export async function loadEscrowBounty(service, id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw Error('Invalid bounty ID.');
  const records = await readRecords(service.connection, bountyAddress(id));
  const manifest = records.find(record => record.id === id && record.kind === 'bounty' && record.op !== 'chunk');
  if (!manifest) throw Error('The published bounty was not found.');
  const bounty = await readDocument(service.connection, manifest);
  if (!validBounty(bounty)) throw Error('The bounty portfolio is invalid.');
  const { escrow } = service.terms(bounty.actor, bounty.value.nonce);
  if (JSON.stringify(escrow) !== JSON.stringify(bounty.value.escrow)) throw Error('This campaign uses a different bounty coordinator.');
  return bounty;
}

async function send(service, transaction, signers = [], feePayer = service.coordinator.publicKey) {
  const { value: lifetime } = await service.connection.getLatestBlockhashAndContext('finalized');
  transaction.feePayer = feePayer;
  transaction.recentBlockhash = lifetime.blockhash;
  transaction.partialSign(...signers);
  const signature = await service.connection.sendRawTransaction(transaction.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' });
  const result = await service.connection.confirmTransaction({ signature, ...lifetime }, 'finalized');
  if (result.value.err) throw Error('The escrow settlement transaction failed.');
  return signature;
}

const releaseAccounts = (service, bounty) => {
  const escrow = bounty.value.escrow;
  const offer = bountyEscrowOffer(escrow);
  return {
    caller: service.coordinator.publicKey, offer, vault: vaultPda(offer), tutor: new PublicKey(escrow.tutor),
    tutorToken: escrowTokenAccount(escrow.mint, escrow.tutor), profile: profilePda(new PublicKey(escrow.tutor)), tokenProgram: TOKEN_PROGRAM_ID,
  };
};

export async function refundInstructions(service, bounty) {
  const { escrow } = service.terms(bounty.actor, bounty.value.nonce);
  const sponsor = new PublicKey(bounty.actor);
  const offer = bountyEscrowOffer(escrow);
  const studentToken = escrowTokenAccount(escrow.mint, escrow.coordinator);
  return [
    await service.program.methods.refund().accounts({ caller: new PublicKey(escrow.tutor), offer, vault: vaultPda(offer), tutor: new PublicKey(escrow.tutor), studentToken, tokenProgram: TOKEN_PROGRAM_ID }).instruction(),
    createAssociatedTokenAccountIdempotentInstruction(sponsor, escrowTokenAccount(escrow.mint, sponsor), sponsor, new PublicKey(escrow.mint)),
    createTransferCheckedInstruction(studentToken, new PublicKey(escrow.mint), escrowTokenAccount(escrow.mint, sponsor), new PublicKey(escrow.coordinator), BigInt(bounty.value.reward), 6),
  ];
}

export async function cosignBountyCancellation(service, bounty, encoded) {
  const state = await bountyState(service.connection, bounty);
  const timestamp = await service.connection.getBlockTime(await service.connection.getSlot('finalized'));
  if (state.cancellation || !bountyCancellation(bounty, state, timestamp ?? NaN).eligible) throw Error('This bounty does not meet all three cancellation conditions.');
  const { tutor } = service.terms(bounty.actor, bounty.value.nonce);
  const escrow = bounty.value.escrow;
  if (JSON.stringify({ ...service.terms(bounty.actor, bounty.value.nonce).escrow, offer: escrow.offer }) !== JSON.stringify(escrow)) throw Error('The escrow terms do not match this sponsor.');
  await inspectBountyEscrow(service.connection, service.program, bounty);
  const transaction = Transaction.from(Buffer.from(encoded, 'base64'));
  if (!transaction.feePayer?.equals(new PublicKey(bounty.actor)) || !transaction.verifySignatures(false) ||
      !transaction.signatures.find(signature => signature.publicKey.toBase58() === bounty.actor)?.signature) throw Error('The creator must approve cancellation.');
  const wanted = await refundInstructions(service, bounty);
  const actual = transaction.instructions.filter(instruction => !instruction.programId.equals(ComputeBudgetProgram.programId));
  if (actual.length !== wanted.length + 2) throw Error('The cancellation instructions were changed.');
  const index = actual[0];
  const expectedIndex = referenceInstruction(new PublicKey(bounty.actor), [bountyAddress(bounty.id), PROGRAM_ID]);
  if (instructionFingerprint(index) !== instructionFingerprint(expectedIndex)) throw Error('The cancellation index was changed.');
  const document = await prepareDocument(bounty.actor, 'bounty-close', { bountyId: bounty.id, policy: 2 });
  const memo = actual.at(-1);
  const expectedRecord = { v: 1, op: 'inline', id: document.id, actor: bounty.actor, kind: 'bounty-close', value: document.value };
  if (!memo.programId.equals(new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')) ||
      memo.data.toString('utf8') !== 'paystud:json:1:' + JSON.stringify(expectedRecord)) throw Error('The cancellation receipt was changed.');
  if (wanted.some((instruction, position) => instructionFingerprint(instruction) !== instructionFingerprint(actual[position + 1]))) throw Error('The cancellation instructions were changed.');
  const expectedMemo = new TransactionInstruction({
    keys: [{ pubkey: new PublicKey(bounty.actor), isSigner: true, isWritable: false }],
    programId: new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'),
    data: Buffer.from('paystud:json:1:' + JSON.stringify(expectedRecord)),
  });
  const expectedTransaction = new Transaction({ feePayer: new PublicKey(bounty.actor), recentBlockhash: transaction.recentBlockhash })
    .add(expectedIndex, ...wanted, expectedMemo);
  if (fundingFingerprint(transaction) !== fundingFingerprint(expectedTransaction)) throw Error('The cancellation transaction privileges were changed.');
  transaction.partialSign(tutor, service.coordinator);
  if (!transaction.verifySignatures()) throw Error('The escrow refund is missing a required signature.');
  return transaction.serialize().toString('base64');
}

export async function settleBounty(service, bounty) {
  const state = await bountyState(service.connection, bounty);
  if (state.cancellation || state.award || state.phase !== 'final') return { status: state.phase };
  const escrow = await inspectBountyEscrow(service.connection, service.program, bounty);
  const { tutor } = service.terms(bounty.actor, bounty.value.nonce);
  const { gasWallet } = service.terms(bounty.actor, bounty.value.nonce);
  const mint = new PublicKey(bounty.value.escrow.mint);
  const tutorToken = escrowTokenAccount(mint, tutor.publicKey);
  if (escrow.status === 'booked' || escrow.status === 'delivered') {
    const transaction = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(gasWallet.publicKey, tutorToken, tutor.publicKey, mint));
    transaction.add(await service.program.methods.confirmComplete().accounts(releaseAccounts(service, bounty)).instruction());
    await send(service, transaction, [service.coordinator, gasWallet], gasWallet.publicKey);
  } else if (escrow.status !== 'completed') return { status: escrow.status };
  const payouts = state.leaderboard.filter(row => row.prize > 0).map(row => ({ wallet: row.wallet, amount: row.prize, key: `rank-${row.rank}` }));
  const remainder = bounty.value.reward - payouts.reduce((sum, row) => sum + row.amount, 0);
  if (remainder > 0) payouts.push({ wallet: bounty.actor, amount: remainder, key: 'unused' });
  let processed = 0;
  for (const payout of payouts) {
    const seed = createHmac('sha256', bounty.id).update(payout.key).digest('hex').slice(0, 32);
    const marker = await PublicKey.createWithSeed(gasWallet.publicKey, seed, SystemProgram.programId);
    if (await service.connection.getAccountInfo(marker, 'finalized')) continue;
    if (processed >= 12) return { status: 'settling' };
    const wallet = new PublicKey(payout.wallet);
    const target = escrowTokenAccount(mint, wallet);
    const transaction = new Transaction().add(
      SystemProgram.createAccountWithSeed({ fromPubkey: gasWallet.publicKey, basePubkey: gasWallet.publicKey, newAccountPubkey: marker, seed, space: 0, lamports: await service.connection.getMinimumBalanceForRentExemption(0), programId: SystemProgram.programId }),
      createAssociatedTokenAccountIdempotentInstruction(gasWallet.publicKey, target, wallet, mint),
      createTransferCheckedInstruction(tutorToken, mint, target, tutor.publicKey, BigInt(payout.amount), 6),
    );
    await send(service, transaction, [tutor, gasWallet], gasWallet.publicKey);
    processed++;
  }
  const document = await prepareDocument(service.coordinator.publicKey, 'bounty-settlement', { bountyId: bounty.id, scoreboardId: state.scoreboard.id });
  const signature = await writeDocument(service.program, document, [bountyAddress(bounty.id)]);
  return { status: 'settled', signature };
}

export async function settleAllBounties(service) {
  const bounties = (await readDocuments(service.connection, bountyDirectory, 'bounty')).filter(validBounty);
  const results = [];
  for (const bounty of bounties) {
    if (!bounty.value.escrow || bounty.value.escrow.coordinator !== service.coordinator.publicKey.toBase58()) continue;
    try { results.push({ id: bounty.id, ...await settleBounty(service, bounty) }); }
    catch (error) { results.push({ id: bounty.id, error: error.message }); }
  }
  return results;
}
