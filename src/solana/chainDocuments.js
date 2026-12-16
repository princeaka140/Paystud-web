import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import bs58 from 'bs58';
import { PROGRAM_ID } from './config.js';

const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const PREFIX = 'paystud:json:1:';
export const CHUNK_LENGTH = 620;
const documentCache = new Map();
const pendingWrites = new Map();
const invalidDocument = message => Object.assign(Error(message), { code: 'INVALID_CHAIN_DOCUMENT' });
export const recordAddress = label => PublicKey.findProgramAddressSync([Buffer.from('json-records'), Buffer.from(label.slice(0, 32))], PROGRAM_ID)[0];
const documentAddress = id => PublicKey.findProgramAddressSync([Buffer.from('json-document'), Buffer.from(id, 'hex')], PROGRAM_ID)[0];
export const bountyDirectory = recordAddress('bounties-v1');
export const profileDirectory = recordAddress('tutor-names-v1');
export const bountyAddress = id => documentAddress(id);

async function digest(value) {
  return Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(value, 'utf8'))).toString('hex');
}

export function referenceInstruction(actor, references) {
  const instruction = SystemProgram.transfer({ fromPubkey: actor, toPubkey: actor, lamports: 0 });
  for (const reference of references) instruction.keys.push({ pubkey: new PublicKey(reference), isSigner: false, isWritable: false });
  return instruction;
}

function memoInstruction(actor, record) {
  return new TransactionInstruction({ programId: MEMO, keys: [{ pubkey: actor, isSigner: true, isWritable: false }], data: Buffer.from(PREFIX + JSON.stringify(record)) });
}

export async function prepareDocument(actor, kind, value) {
  const json = JSON.stringify({ kind, actor: String(actor), value });
  const hash = await digest(json);
  const encoded = Buffer.from(json, 'utf8').toString('base64');
  const parts = [];
  for (let index = 0; index < encoded.length; index += CHUNK_LENGTH) parts.push(encoded.slice(index, index + CHUNK_LENGTH));
  return { id: hash, hash, kind, actor: String(actor), parts, value };
}

export function decodeChainRecord(text, signers) {
  if (!text.startsWith(PREFIX)) return null;
  try {
    const record = JSON.parse(text.slice(PREFIX.length));
    if (record.v !== 1 || !signers.includes(record.actor) || typeof record.id !== 'string' || !/^[a-f0-9]{64}$/.test(record.id) || !['chunk', 'commit', 'inline'].includes(record.op)) return null;
    if (record.op !== 'chunk' && (typeof record.kind !== 'string' || !/^[a-z0-9-]{1,64}$/.test(record.kind))) return null;
    return record;
  } catch { return null; }
}

function parseRecord(transaction, reference, receipt) {
  if (!transaction || transaction.meta?.err) return [];
  const message = transaction.transaction.message;
  if (!message.accountKeys.some(key => key.pubkey.equals(reference))) return [];
  const signers = message.accountKeys.filter(key => key.signer).map(key => key.pubkey.toBase58());
  return message.instructions.flatMap(instruction => {
    if (!instruction.programId.equals(MEMO)) return [];
    const text = typeof instruction.parsed === 'string' ? instruction.parsed : instruction.data ? Buffer.from(bs58.decode(instruction.data)).toString('utf8') : '';
    const record = decodeChainRecord(text, signers);
    return record ? [{ ...record, signature: receipt.signature, slot: receipt.slot, blockTime: receipt.blockTime, transaction }] : [];
  });
}

export async function readRecords(connection, reference, commitment = 'finalized') {
  const address = new PublicKey(reference);
  const records = [];
  let before;
  while (true) {
    const receipts = await connection.getSignaturesForAddress(address, { limit: 100, before }, commitment);
    if (!receipts.length) break;
    for (let offset = 0; offset < receipts.length; offset += 8) {
      const batch = receipts.slice(offset, offset + 8).filter(row => !row.err);
      const transactions = await Promise.all(batch.map(row => connection.getParsedTransaction(row.signature, { commitment, maxSupportedTransactionVersion: 0 })));
      for (let index = 0; index < batch.length; index++) {
        if (!transactions[index]) throw Error('Some on-chain records are unavailable from this RPC. Refresh before submitting another transaction.');
        records.push(...parseRecord(transactions[index], address, batch[index]));
      }
    }
    before = receipts[receipts.length - 1].signature;
    if (receipts.length < 100) break;
  }
  return records;
}

export async function readDocument(connection, manifest) {
  const key = connection.rpcEndpoint + ':' + manifest.id;
  if (documentCache.has(key)) return documentCache.get(key);
  if (manifest.op === 'inline') {
    const json = JSON.stringify({ kind: manifest.kind, actor: manifest.actor, value: manifest.value });
    if (await digest(json) !== manifest.id) throw invalidDocument('The on-chain document failed its integrity check.');
    const result = { ...manifest };
    delete result.transaction;
    return result;
  }
  if (manifest.op !== 'commit' || !Number.isInteger(manifest.parts) || manifest.parts < 1 || manifest.parts > 50000) throw invalidDocument('Invalid on-chain document.');
  const records = await readRecords(connection, documentAddress(manifest.id));
  const chunks = new Map();
  for (const record of records) {
    if (record.op === 'chunk' && record.id === manifest.id && record.actor === manifest.actor && Number.isInteger(record.index) && record.index >= 0 && record.index < manifest.parts && typeof record.data === 'string' && /^[A-Za-z0-9+/=]+$/.test(record.data) && record.data.length <= CHUNK_LENGTH) {
      const previous = chunks.get(record.index);
      if (previous && previous !== record.data) throw invalidDocument('Conflicting on-chain document chunks.');
      chunks.set(record.index, record.data);
    }
  }
  if (chunks.size !== manifest.parts) throw invalidDocument('This on-chain upload is incomplete.');
  const encoded = Array.from({ length: manifest.parts }, (_, index) => chunks.get(index)).join('');
  const json = Buffer.from(encoded, 'base64').toString('utf8');
  if (await digest(json) !== manifest.id) throw invalidDocument('The on-chain document failed its integrity check.');
  let document;
  try { document = JSON.parse(json); } catch { throw invalidDocument('Invalid on-chain JSON.'); }
  if (document.actor !== manifest.actor || document.kind !== manifest.kind) throw invalidDocument('The on-chain document signature does not match its content.');
  const result = { ...manifest, value: document.value };
  delete result.transaction;
  if (documentCache.size > 100) documentCache.delete(documentCache.keys().next().value);
  documentCache.set(key, result);
  return result;
}

export async function readDocuments(connection, reference, kind) {
  const records = await readRecords(connection, reference);
  const manifests = [...new Map(records.filter(record => ['commit', 'inline'].includes(record.op) && (!kind || record.kind === kind)).map(record => [record.id, record])).values()];
  const documents = [];
  for (let offset = 0; offset < manifests.length; offset += 4) {
    const batch = await Promise.all(manifests.slice(offset, offset + 4).map(async record => {
      try { return await readDocument(connection, record); }
      catch (error) { if (error.code === 'INVALID_CHAIN_DOCUMENT') return null; throw error; }
    }));
    documents.push(...batch.filter(Boolean));
  }
  return documents;
}

async function resolvePending(connection, key) {
  const pending = pendingWrites.get(key);
  if (!pending) return false;
  const { value: statuses } = await connection.getSignatureStatuses([pending.signature], { searchTransactionHistory: true });
  const status = statuses[0];
  if (status?.err) { pendingWrites.delete(key); return false; }
  if (status?.confirmationStatus === 'finalized') { pendingWrites.delete(key); return true; }
  if (!status && !(await connection.isBlockhashValid(pending.blockhash, 'finalized')).value) {
    pendingWrites.delete(key);
    return false;
  }
  const error = Error('The previous transaction is still being checked. Refresh its receipt before approving another payment.');
  error.signature = pending.signature;
  throw error;
}

function buildTasks(document, actor, references, instructions = []) {
  const address = documentAddress(document.id);
  const transactionFor = (record, final) => {
    const transaction = new Transaction().add(referenceInstruction(actor, final ? [address, ...references, PROGRAM_ID] : [address]));
    if (final && instructions.length) transaction.add(...instructions);
    transaction.add(memoInstruction(actor, record));
    transaction.feePayer = actor;
    transaction.recentBlockhash = actor.toBase58(); // Replaced with a fresh blockhash before signing.
    return transaction;
  };
  const inline = { v: 1, op: 'inline', id: document.id, actor: document.actor, kind: document.kind, value: document.value };
  const transaction = transactionFor(inline, true);
  try {
    if (Buffer.byteLength(PREFIX + JSON.stringify(inline), 'utf8') <= 900 && transaction.serialize({ requireAllSignatures: false, verifySignatures: false }).length <= 1168) return [{ record: inline, transaction, key: document.id + ':commit' }];
  } catch { /* Larger documents use chunk transactions. */ }
  const records = document.parts.map((data, index) => ({ v: 1, op: 'chunk', id: document.id, actor: document.actor, index, data }));
  records.push({ v: 1, op: 'commit', id: document.id, actor: document.actor, kind: document.kind, parts: document.parts.length });
  return records.map(record => ({ record, transaction: transactionFor(record, record.op === 'commit'), key: document.id + ':' + (record.op === 'commit' ? 'commit' : record.index) }));
}

async function networkFee(connection, transactions) {
  const fees = new Map();
  let total = 0;
  for (const transaction of transactions) {
    const message = transaction.compileMessage();
    const signatures = message.header.numRequiredSignatures + ':' + transaction.instructions.map(instruction => instruction.programId.toBase58()).join(',') + ':' + transaction.instructions.filter(instruction => instruction.programId.equals(ComputeBudgetProgram.programId)).map(instruction => instruction.data.toString('hex')).join(',');
    if (!fees.has(signatures)) {
      const result = await connection.getFeeForMessage(message, 'confirmed');
      if (result.value == null) throw Error('The network fee could not be calculated. Try again before approving.');
      fees.set(signatures, result.value);
    }
    total += fees.get(signatures);
  }
  return total;
}

export async function estimateDocumentWrite(connection, document, references = []) {
  const actor = new PublicKey(document.actor);
  const tasks = buildTasks(document, new PublicKey(document.actor), references);
  const { value: lifetime } = await connection.getLatestBlockhashAndContext('finalized');
  tasks.forEach(task => { task.transaction.feePayer = actor; task.transaction.recentBlockhash = lifetime.blockhash; });
  return { transactions: tasks.length, feeLamports: await networkFee(connection, tasks.map(task => task.transaction)) };
}

async function broadcast(connection, tasks, contextSlot) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, tasks.length) }, async () => {
    while (next < tasks.length) {
      const task = tasks[next++];
      try {
        task.attempted = true;
        await connection.sendRawTransaction(task.bytes, { skipPreflight: false, preflightCommitment: 'confirmed', minContextSlot: contextSlot });
        task.lastError = null;
      } catch (error) { task.lastError = error; }
    }
  }));
}

async function waitForBatch(connection, tasks, lifetime, contextSlot, finalized, onProgress) {
  const started = Date.now();
  while (true) {
    const statuses = [];
    for (let offset = 0; offset < tasks.length; offset += 256) {
      const result = await connection.getSignatureStatuses(tasks.slice(offset, offset + 256).map(task => task.signature), { searchTransactionHistory: true });
      statuses.push(...result.value);
    }
    let completed = 0;
    const missing = [];
    for (let index = 0; index < tasks.length; index++) {
      const task = tasks[index];
      const status = statuses[index];
      if (status?.err) {
        pendingWrites.delete(task.key);
        throw Object.assign(Error('An upload transaction failed. Completed chunks are retained for retry.'), { signature: task.signature });
      }
      if (status?.confirmationStatus === 'finalized') pendingWrites.delete(task.key);
      if (status?.confirmationStatus === 'finalized' || (!finalized && status?.confirmationStatus === 'confirmed')) completed++;
      if (!status && task.lastError?.transactionMessage && !/blockhash not found/i.test(task.lastError.transactionMessage)) {
        pendingWrites.delete(task.key);
        throw Object.assign(Error(task.lastError.transactionMessage), { signature: task.signature });
      }
      if (!status) missing.push(task);
    }
    onProgress(completed);
    if (completed === tasks.length) return;
    if (Date.now() - started > 180000 || (missing.length && (await connection.getBlockHeight('confirmed')) > lifetime.lastValidBlockHeight)) {
      const task = missing[0] || tasks.find((_, index) => statuses[index]?.confirmationStatus !== 'finalized');
      throw Object.assign(Error('The network has not completed this upload. Refresh and retry to resume the saved chunks.'), { signature: task.signature });
    }
    if (missing.length) await broadcast(connection, missing, contextSlot);
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
}

// The wallet approves the complete upload once. Signed chunks are sent in parallel,
// followed by the commit after every chunk has reached confirmed commitment.
export async function writeDocument(program, document, references, { instructions = [], onProgress = () => {}, beforeCommit, preTransactions = [], coSign, afterFunding, requiredLamports = 0 } = {}) {
  const provider = program.provider;
  const connection = provider.connection;
  const actor = provider.publicKey;
  if (actor.toBase58() !== document.actor) throw Error('The connected wallet changed. Reopen this form.');
  onProgress({ phase: 'preparing', completed: 0, total: 1 });
  const existing = await readRecords(connection, documentAddress(document.id));
  const committed = existing.find(record => ['commit', 'inline'].includes(record.op) && record.id === document.id && record.actor === document.actor);
  if (committed) return committed.signature;
  const stored = new Set(existing.filter(record => record.op === 'chunk' && record.actor === document.actor && record.id === document.id && document.parts[record.index] === record.data).map(record => record.index));
  const preliminary = preTransactions.map(({ name, transaction }) => ({ record: { op: 'funding' }, transaction, key: document.id + ':' + name }));
  const candidates = [...preliminary, ...buildTasks(document, actor, references, instructions).filter(task => task.record.op !== 'chunk' || !stored.has(task.record.index))];
  const tasks = [];
  let previousSignature;
  for (const task of candidates) {
    const pending = pendingWrites.get(task.key);
    if (await resolvePending(connection, task.key)) { previousSignature = pending.signature; continue; }
    tasks.push(task);
  }
  if (!tasks.length) return previousSignature;
  if (tasks.length > 1 && !provider.wallet.signAllTransactions) throw Error('This upload needs a wallet with batch approval support, such as Phantom.');
  if (beforeCommit) await beforeCommit();
  const { context, value: lifetime } = await connection.getLatestBlockhashAndContext('finalized');
  tasks.forEach(task => { task.transaction.feePayer = actor; task.transaction.recentBlockhash = lifetime.blockhash; });
  let feeLamports = await networkFee(connection, tasks.map(task => task.transaction));
  const availableLamports = await connection.getBalance(actor, 'confirmed');
  if (availableLamports < feeLamports + requiredLamports) throw Error(`Your wallet needs at least ${(feeLamports + requiredLamports) / 1e9} SOL for the complete upload and its account funding.`);
  onProgress({ phase: 'approval', completed: 0, total: tasks.length, feeLamports });
  const fingerprint = transaction => JSON.stringify(transaction.instructions.filter(instruction => !instruction.programId.equals(ComputeBudgetProgram.programId)).map(instruction => ({ program: instruction.programId.toBase58(), accounts: instruction.keys.map(key => key.pubkey.toBase58()), data: instruction.data.toString('base64') })));
  const originals = tasks.map(task => fingerprint(task.transaction));
  let signed = tasks.length === 1 ? [await provider.wallet.signTransaction(tasks[0].transaction)] : await provider.wallet.signAllTransactions(tasks.map(task => task.transaction));
  if (signed.length !== tasks.length) throw Error('The wallet did not approve the complete upload.');
  for (let index = 0; index < tasks.length; index++) {
    const transaction = signed[index];
    if (!transaction.feePayer?.equals(actor) || transaction.recentBlockhash !== lifetime.blockhash || fingerprint(transaction) !== originals[index]) throw Error('The signed upload does not match the requested content. Reopen this form.');
  }
  if (coSign) signed = await coSign(signed, tasks);
  if (signed.length !== tasks.length) throw Error('The escrow co-signature batch is incomplete.');
  for (let index = 0; index < tasks.length; index++) {
    const transaction = signed[index];
    if (!transaction.feePayer?.equals(actor) || transaction.recentBlockhash !== lifetime.blockhash || fingerprint(transaction) !== originals[index]) throw Error('The escrow signature changed the approved transaction.');
    const bytes = transaction.serialize();
    if (bytes.length > 1232) throw Error('This record exceeds the Solana transaction size.');
    Object.assign(tasks[index], { bytes, signature: bs58.encode(transaction.signature) });
  }
  feeLamports = await networkFee(connection, signed);
  if (availableLamports < feeLamports + requiredLamports) throw Error(`The wallet's selected fees require ${(feeLamports + requiredLamports) / 1e9} SOL for the complete upload.`);
  if (!(await connection.isBlockhashValid(lifetime.blockhash, { commitment: 'confirmed', minContextSlot: context.slot })).value) throw Error('The upload expired during wallet approval. Retry to approve a fresh batch.');
  tasks.forEach(task => pendingWrites.set(task.key, { signature: task.signature, blockhash: lifetime.blockhash }));
  const report = (phase, completed) => onProgress({ phase, completed, total: tasks.length, feeLamports });
  const chunks = tasks.filter(task => task.record.op === 'chunk');
  const funding = tasks.filter(task => task.record.op === 'funding');
  const commit = tasks.filter(task => task.record.op !== 'chunk' && task.record.op !== 'funding');
  try {
    if (chunks.length) {
      report('uploading', 0);
      await broadcast(connection, chunks, context.slot);
      await waitForBatch(connection, chunks, lifetime, context.slot, false, completed => report('uploading', completed));
      if (beforeCommit) await beforeCommit();
    }
    for (const task of funding) {
      await broadcast(connection, [task], context.slot);
      await waitForBatch(connection, [task], lifetime, context.slot, true, () => {});
    }
    if (funding.length && beforeCommit) await beforeCommit();
    if (afterFunding) await afterFunding();
    await broadcast(connection, commit, context.slot);
    await waitForBatch(connection, tasks, lifetime, context.slot, true, completed => report('finalizing', completed));
  } catch (error) {
    tasks.filter(task => !task.attempted).forEach(task => pendingWrites.delete(task.key));
    error.signature ||= commit.find(task => task.attempted)?.signature || chunks.find(task => task.attempted)?.signature;
    throw error;
  }
  report('complete', tasks.length);
  return commit[0]?.signature || previousSignature;
}

