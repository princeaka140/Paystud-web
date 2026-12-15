import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { Connection, Keypair, PublicKey, SystemProgram } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import bs58 from 'bs58';
import { BOOK_TOPIC_PREFIX, BOOK_MEMO_PREFIX, bookListing, parseBookMemo } from '../shared/bookLoop.js';

const bundle = await build({
  stdin: { contents: 'export * from "./src/solana/bookLoop.js"; export { getProgram } from "./src/solana/program.js";', resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  define: { 'import.meta.env': '{}' },
});
const loaded = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), loaded, loaded.exports);
const { giveBook, getProgram, readBookDetails } = loaded.exports;
const { BN } = createRequire(import.meta.url)('@coral-xyz/anchor');

const draft = (fields = {}) => ({
  title: 'Physics for students', author: 'Third edition', subject: 'Physics', condition: 'Good',
  campus: 'Lagos campus', notes: 'Pickup at the library', minimum: true,
  price: '7.123456', when: new Date(Date.now() + 86400000).toISOString(), ...fields,
});

test('minimum-contribution and custom listings encode their exact payable price', () => {
  const minimum = bookListing(draft());
  assert.equal(minimum.price, 0.05);
  const custom = bookListing(draft({ minimum: false }));
  assert.equal(custom.price, 7.123456);
  assert.equal(custom.topic, BOOK_TOPIC_PREFIX + 'Physics for students');
  assert.equal(parseBookMemo(custom.memo, custom).campus, 'Lagos campus');
  for (const price of ['0', '-1', '0.049999', 'NaN', 'Infinity', '1e3', '0.1234567']) {
    assert.throws(() => bookListing(draft({ minimum: false, price })));
  }
  assert.throws(() => bookListing(draft({ title: '界'.repeat(20) })), /55 bytes/);
  assert.throws(() => bookListing(draft({ notes: 'x'.repeat(500) })), /one on-chain transaction/);
  assert.throws(() => bookListing(draft({ when: new Date().toISOString() })), /five minutes/);
  assert.equal(parseBookMemo(minimum.memo, { topic: BOOK_TOPIC_PREFIX + 'Another book' }), null);
  assert.equal(parseBookMemo(BOOK_MEMO_PREFIX + '{invalid}', minimum), null);
});

test('listing uses the existing create_offer and fits a Solana transaction with profile creation and metadata', async () => {
  const owner = Keypair.generate();
  const connection = new Connection('http://localhost:8899');
  let profileExists = false;
  connection.getAccountInfo = async () => profileExists ? { data: Buffer.alloc(0) } : null;
  const program = getProgram(connection, { publicKey: owner.publicKey });
  const transactions = [];
  program.provider.sendAndConfirm = async transaction => {
    transaction.feePayer = owner.publicKey;
    transaction.recentBlockhash = Keypair.generate().publicKey.toBase58();
    transaction.sign(owner);
    assert.ok(transaction.serialize().length <= 1232);
    transactions.push(transaction);
    return 'listing-signature';
  };
  const large = draft({ title: 't'.repeat(55), author: 'a'.repeat(60), subject: 's'.repeat(50), campus: 'c'.repeat(70), notes: 'n'.repeat(100) });
  assert.equal(await giveBook(program, large, 'Giver'), 'listing-signature');
  const decode = transaction => transaction.instructions.filter(instruction => instruction.programId.equals(program.programId))
    .map(instruction => program.coder.instruction.decode(instruction.data));
  assert.deepEqual(decode(transactions[0]).map(instruction => instruction.name), ['createProfile', 'createOffer']);
  assert.equal(decode(transactions[0])[1].data.price.toNumber(), 50000);
  const memo = transactions[0].instructions.find(instruction => instruction.data.toString().startsWith(BOOK_MEMO_PREFIX));
  assert.equal(JSON.parse(memo.data.toString().slice(BOOK_MEMO_PREFIX.length)).notes.length, 100);
  assert.ok(memo.keys[0].pubkey.equals(owner.publicKey) && memo.keys[0].isSigner);
  profileExists = true;
  await giveBook(program, draft({ minimum: false }), 'Giver');
  assert.deepEqual(decode(transactions[1]).map(instruction => instruction.name), ['createOffer']);
  assert.equal(decode(transactions[1])[0].data.price.toNumber(), 7123456);
});

test('book details are read from the signed offer creation, rejecting unrelated memos and failed transactions', async () => {
  const owner = Keypair.generate();
  const program = getProgram(new Connection('http://localhost:8899'), { publicKey: owner.publicKey });
  const offer = { address: Keypair.generate().publicKey, tutor: owner.publicKey, topic: BOOK_TOPIC_PREFIX + 'Physics for students' };
  const listing = bookListing(draft());
  const create = await program.methods.createOffer(new BN(1), listing.topic, new BN(50000), new BN(listing.scheduledAt))
    .accounts({ profile: Keypair.generate().publicKey, offer: offer.address, vault: Keypair.generate().publicKey,
      mint: Keypair.generate().publicKey, tutor: owner.publicKey, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).instruction();
  const parsed = { programId: create.programId, accounts: create.keys.map(key => key.pubkey), data: bs58.encode(create.data) };
  const memoProgram = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
  let calls = 0;
  const connection = {
    rpcEndpoint: 'fixture:book-details',
    getSignaturesForAddress: async () => ['failed', 'unrelated', 'wrong-signer', 'creation'].map(signature => ({ signature, memo: listing.memo })),
    getParsedTransaction: async signature => {
      calls++;
      return { meta: { err: signature === 'failed' ? { error: true } : null }, transaction: { message: {
        accountKeys: [{ signer: signature !== 'wrong-signer', pubkey: owner.publicKey }],
        instructions: [...(signature === 'unrelated' ? [] : [parsed]), { programId: memoProgram, parsed: listing.memo }],
      } } };
    },
  };
  assert.equal((await readBookDetails(connection, offer)).campus, 'Lagos campus');
  assert.equal(calls, 4);
  await readBookDetails(connection, offer);
  assert.equal(calls, 4);
});
