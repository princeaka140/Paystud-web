import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { Keypair, MessageV0, SystemProgram, Transaction, TransactionInstruction, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';

const bundle = await build({
  stdin: { contents: 'export * from "./src/solana/explorerData.js"; export * from "./src/solana/config.js"; export { getProgram } from "./src/solana/program.js";', resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', define: { 'import.meta.env': '{}' },
});
const loaded = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), loaded, loaded.exports);
const { transactionInstructions, transactionKeys, decodeInstructions, tokenBalanceChanges, nativeBalanceChanges, formatTokenAmount, getProgram, txUrl, addrUrl, PROGRAM_ID, instructionTitle } = loaded.exports;
const { BN } = createRequire(import.meta.url)('@coral-xyz/anchor');

test('all explorer URL helpers route transactions and accounts to PayStud', () => {
  assert.equal(txUrl('signature'), '/Paystud-Explorer/signature');
  assert.equal(addrUrl('address'), '/Paystud-Explorer/address/address');
  assert.equal(txUrl('a/b'), '/Paystud-Explorer/a%2Fb');
  for (const file of ['src/PaidStudyGenerator.jsx', 'src/pages/BookLoop.jsx', 'src/pages/AcademicBounties.jsx', 'src/pages/Wallet.jsx', 'src/pages/TrackTransaction.jsx', 'src/TxNotice.jsx']) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /https?:\/\/(explorer\.solana\.com|solscan\.io)/);
  }
  const rewrites = JSON.parse(readFileSync('vercel.json', 'utf8')).rewrites;
  assert.ok(rewrites.some(rule => rule.source === '/Paystud-Explorer/:path*' && rule.destination === '/index.html'));
});

test('v0 account resolution preserves lookup table ordering and instruction permissions', () => {
  const payer = Keypair.generate().publicKey;
  const writable = Keypair.generate().publicKey;
  const readonly = Keypair.generate().publicKey;
  const message = new MessageV0({ header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 1 },
    staticAccountKeys: [payer, SystemProgram.programId], recentBlockhash: Keypair.generate().publicKey.toString(),
    compiledInstructions: [{ programIdIndex: 1, accountKeyIndexes: [0, 2, 3], data: new Uint8Array() }],
    addressTableLookups: [{ accountKey: Keypair.generate().publicKey, writableIndexes: [0], readonlyIndexes: [1] }],
  });
  const transaction = { transaction: { message }, meta: { loadedAddresses: { writable: [writable], readonly: [readonly] } } };
  const keys = transactionKeys(transaction);
  assert.deepEqual(keys.map(key => key.toString()), [payer, SystemProgram.programId, writable, readonly].map(key => key.toString()));
  const [instruction] = decodeInstructions(transaction, keys, {});
  assert.deepEqual(instruction.accounts.map(account => [account.isSigner, account.isWritable]), [[true, true], [false, true], [false, false]]);
});

test('PayStud instructions decode from both legacy base58 and v0 byte arrays', async () => {
  const program = getProgram({});
  const coder = program.coder.instruction;
  const bytes = coder.encode('markDelivered', {});
  const payer = Keypair.generate().publicKey;
  const transaction = new Transaction({ feePayer: payer, recentBlockhash: Keypair.generate().publicKey.toString() });
  transaction.add({ programId: PROGRAM_ID, keys: [{ pubkey: payer, isSigner: true, isWritable: true }], data: bytes });
  const message = transaction.compileMessage();
  const keys = transactionKeys({ transaction: { message } });
  const legacy = decodeInstructions({ transaction: { message } }, keys, program)[0];
  assert.equal(legacy.name, 'Mark Delivered');
  const messageV0 = new MessageV0({ header: message.header, staticAccountKeys: message.accountKeys, recentBlockhash: message.recentBlockhash,
    compiledInstructions: message.instructions.map(instruction => ({ programIdIndex: instruction.programIdIndex, accountKeyIndexes: instruction.accounts, data: Uint8Array.from(bs58.decode(instruction.data)) })), addressTableLookups: [] });
  const versioned = decodeInstructions({ transaction: { message: messageV0 } }, keys, program)[0];
  assert.equal(versioned.name, legacy.name);
  assert.equal(versioned.isPayStud, true);
  assert.equal(versioned.decodeError, '');
  const priceData = coder.encode('createOffer', { offerId: new BN(1), topic: 'Physics', price: new BN(50000), scheduledAt: new BN(1800000000) });
  message.instructions[0].data = bs58.encode(priceData);
  assert.ok(decodeInstructions({ transaction: { message } }, keys, program)[0].args.some(argument => argument.name === 'price' && argument.data === '50000'));
  assert.equal(instructionTitle('confirm_complete'), 'Confirm Complete');
});

test('balance changes retain token precision, closed accounts, fees, and rent deltas', () => {
  const owner = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey.toString();
  const balance = (accountIndex, amount) => ({ accountIndex, mint, owner: owner.toString(), uiTokenAmount: { amount, decimals: 6 } });
  const changes = tokenBalanceChanges({ preTokenBalances: [balance(0, '1120000'), balance(1, '12')], postTokenBalances: [balance(0, '457'), balance(2, '1119543')] }, [owner, owner, owner]);
  assert.deepEqual(changes.map(item => item.amount), ['-1.119543', '-0.000012', '+1.119543']);
  assert.equal(formatTokenAmount(1234567890123456789n, 9), '+1234567890.123456789');
  const native = nativeBalanceChanges({ transaction: { message: { isAccountSigner: () => true } }, meta: { preBalances: [1000000000], postBalances: [999999999] } }, [owner]);
  assert.equal(native[0].amount, '-0.000000001 SOL');
});

test('signed PayStud memo payloads decode as readable content and reject an unsigned actor', () => {
  const signer = Keypair.generate().publicKey;
  const other = Keypair.generate().publicKey;
  const record = { v: 1, op: 'inline', id: 'a'.repeat(64), actor: signer.toBase58(), kind: 'bounty', value: { title: 'Physics challenge', description: 'Build a demo.' } };
  const transaction = new Transaction({ feePayer: signer, recentBlockhash: other.toBase58() });
  const instruction = new TransactionInstruction({ programId: new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'), keys: [{ pubkey: signer, isSigner: true, isWritable: false }], data: Buffer.from('paystud:json:1:' + JSON.stringify(record)) });
  transaction.add(instruction);
  const decode = () => { const value = { transaction: { message: transaction.compileMessage() } }; return decodeInstructions(value, transactionKeys(value), {})[0]; };
  assert.equal(decode().chainRecord.value.title, 'Physics challenge');
  instruction.data = Buffer.from('paystud:json:1:' + JSON.stringify({ ...record, actor: other.toBase58() }));
  assert.equal(decode().chainRecord, null);
  instruction.data = Buffer.from('Ordinary student message');
  assert.equal(decode().memoText, 'Ordinary student message');
});


test('transaction details retain PayStud arguments and nested calls in execution order', () => {
  const program = getProgram({});
  const payer = Keypair.generate().publicKey;
  const transaction = new Transaction({ feePayer: payer, recentBlockhash: Keypair.generate().publicKey.toString() });
  transaction.add(
    new TransactionInstruction({ programId: PROGRAM_ID, keys: [{ pubkey: payer, isSigner: true, isWritable: true }],
      data: program.coder.instruction.encode('createOffer', { offerId: new BN(12), topic: 'Mathematics', price: new BN(50000), scheduledAt: new BN(1800000000) }) }),
    SystemProgram.transfer({ fromPubkey: payer, toPubkey: Keypair.generate().publicKey, lamports: 10 }),
  );
  const message = transaction.compileMessage();
  const details = { transaction: { transaction: { message }, meta: { innerInstructions: [{ index: 0, instructions: [{ ...message.instructions[0], data: bs58.encode(program.coder.instruction.encode('markDelivered', {})) }] }] } }, program };
  details.keys = transactionKeys(details.transaction);
  details.instructions = decodeInstructions(details.transaction, details.keys, program);
  const instructions = transactionInstructions(details);
  assert.deepEqual(instructions.map(item => [item.index, item.parent]), [[0, undefined], [0, 0], [1, undefined]]);
  assert.equal(instructions[0].name, 'Create Offer');
  assert.ok(instructions[0].args.some(argument => argument.name === 'topic' && argument.data === 'Mathematics'));
  assert.equal(instructions[1].name, 'Mark Delivered');
  assert.deepEqual(instructions[1].args, []);
  assert.equal(instructions[1].accounts[0].pubkey.toString(), payer.toString());
  assert.equal(instructions[2].isPayStud, false);
  assert.ok(instructions[2].rawData);
  details.transaction.meta = null;
  assert.equal(transactionInstructions(details).length, 2);
});
