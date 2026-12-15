import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, SendTransactionError, SystemProgram, Transaction } from '@solana/web3.js';
import { PaystudProvider } from '../src/solana/provider.js';

function setup() {
  const payer = Keypair.generate();
  const lifetimes = [0, 1].map((_, index) => ({
    context: { slot: 100 + index },
    value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 300 + index },
  }));
  const signed = [], submitted = [], confirmed = [];
  let blockhashCalls = 0;
  const connection = {
    getLatestBlockhashAndContext: async commitment => {
      assert.equal(commitment, 'finalized');
      return lifetimes[blockhashCalls++];
    },
    isBlockhashValid: async (blockhash, options) => {
      const lifetime = lifetimes.find(item => item.value.blockhash === blockhash);
      assert.deepEqual(options, { commitment: 'confirmed', minContextSlot: lifetime.context.slot });
      return { value: true };
    },
    sendRawTransaction: async (raw, options) => {
      submitted.push({ transaction: Transaction.from(raw), options });
      return 'confirmed-signature';
    },
    confirmTransaction: async (strategy, commitment) => {
      confirmed.push({ strategy, commitment });
      return { value: { err: null } };
    },
  };
  const provider = new PaystudProvider(connection, {
    publicKey: payer.publicKey,
    signTransaction: async transaction => {
      transaction.partialSign(payer);
      signed.push(transaction.recentBlockhash);
      return transaction;
    },
  }, { commitment: 'confirmed', preflightCommitment: 'confirmed' });
  const transaction = new Transaction().add(SystemProgram.transfer({
    fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1,
  }));
  return { provider, connection, transaction, signed, submitted, confirmed, lifetimes };
}

test('wallet transactions use a finalized blockhash, minimum RPC slot and block-height confirmation', async () => {
  const fixture = setup();
  const { provider, transaction, submitted, confirmed, lifetimes } = fixture;
  assert.equal(await provider.sendAndConfirm(transaction), 'confirmed-signature');
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].transaction.verifySignatures(), true);
  assert.equal(submitted[0].options.minContextSlot, 100);
  assert.equal(submitted[0].options.preflightCommitment, 'confirmed');
  assert.equal(submitted[0].options.skipPreflight, false);
  assert.deepEqual(confirmed, [{ strategy: {
    signature: 'confirmed-signature', ...lifetimes[0].value,
  }, commitment: 'confirmed' }]);
});

test('a blockhash that expires during wallet approval is refreshed before any broadcast', async () => {
  const { provider, connection, transaction, signed, submitted, lifetimes } = setup();
  let checks = 0;
  connection.isBlockhashValid = async () => ({ value: checks++ > 0 });
  await provider.sendAndConfirm(transaction);
  assert.deepEqual(signed, lifetimes.map(item => item.value.blockhash));
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].transaction.recentBlockhash, lifetimes[1].value.blockhash);
  assert.equal(submitted[0].options.minContextSlot, 101);
});

test('an explicit preflight blockhash rejection can refresh and request a new signature', async () => {
  const { provider, connection, transaction, signed } = setup();
  let attempts = 0;
  connection.sendRawTransaction = async () => {
    if (attempts++ === 0) throw new SendTransactionError({
      action: 'simulate', signature: '', transactionMessage: 'Blockhash not found', logs: [],
    });
    return 'retry-signature';
  };
  assert.equal(await provider.sendAndConfirm(transaction), 'retry-signature');
  assert.equal(signed.length, 2);
  assert.equal(attempts, 2);
});

test('repeated expiry stops after two approvals without broadcasting', async () => {
  const { provider, connection, transaction, signed, submitted } = setup();
  connection.isBlockhashValid = async () => ({ value: false });
  await assert.rejects(provider.sendAndConfirm(transaction), /expired during wallet approval/);
  assert.equal(signed.length, 2);
  assert.equal(submitted.length, 0);
});

test('network failures during broadcast never trigger a second wallet signature', async () => {
  const { provider, connection, transaction, signed } = setup();
  connection.sendRawTransaction = async () => { throw new Error('Network response lost'); };
  await assert.rejects(provider.sendAndConfirm(transaction), /Network response lost/);
  assert.equal(signed.length, 1);
});

test('confirmation failures retain the broadcast signature without retrying payment', async () => {
  const { provider, connection, transaction, signed, submitted } = setup();
  connection.confirmTransaction = async () => { throw new Error('Confirmation timed out'); };
  await assert.rejects(provider.sendAndConfirm(transaction), error => {
    assert.equal(error.signature, 'confirmed-signature');
    assert.match(error.message, /Check transaction confirmed-signature/);
    return true;
  });
  assert.equal(signed.length, 1);
  assert.equal(submitted.length, 1);
});

test('an on-chain program error is reported with its transaction signature', async () => {
  const { provider, connection, transaction, signed } = setup();
  connection.confirmTransaction = async () => ({ value: { err: { InstructionError: [0, 'InvalidArgument'] } } });
  await assert.rejects(provider.sendAndConfirm(transaction), /InvalidArgument/);
  assert.equal(signed.length, 1);
});
