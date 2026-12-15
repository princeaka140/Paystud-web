import { verify } from "node:crypto";
import { AddressLookupTableAccount, AddressLookupTableProgram, ComputeBudgetProgram, Connection, PublicKey,
  TransactionMessage, VersionedTransaction, clusterApiUrl } from "@solana/web3.js";
import { getAccount, getMint, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import bs58 from "bs58";
import { STUDY_NETWORK, buildStudyPayment, studyTokenAccount, studyTokenAmount } from "../../shared/studyPayment.js";

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export async function devnetConnection(env) {
  const connection = new Connection(env.STUDY_AI_DEVNET_RPC_URL || env.VITE_RPC_URL || clusterApiUrl(STUDY_NETWORK), "finalized");
  if (await connection.getGenesisHash() !== DEVNET_GENESIS) throw Error("AI billing requires Solana devnet.");
  return connection;
}
export async function checkTreasury(connection, treasury, token) {
  const mint = new PublicKey(token.mint);
  const [asset, account] = await Promise.all([
    getMint(connection, mint, "finalized"), getAccount(connection, studyTokenAccount(treasury, mint), "finalized"),
  ]);
  if (!asset.isInitialized || asset.decimals !== token.decimals || !account.isInitialized || account.isFrozen ||
      !account.mint.equals(mint) || !account.owner.equals(new PublicKey(treasury))) throw Error("The receiving devnet token account is unavailable.");
}

export class SignedPaymentError extends Error {}

// Phantom can add Lighthouse runtime assertions: https://docs.phantom.com/developer-powertools/lighthouse
const LIGHTHOUSE = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");

function decodeSignedPayment(encoded) {
  const invalid = "Your wallet returned an unreadable signed payment. Request a fresh payment.";
  if (typeof encoded !== "string" || encoded.length > 1644 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new SignedPaymentError(invalid);
  const raw = Buffer.from(encoded, "base64");
  if (raw.length > 1232 || raw[0] !== 1) throw new SignedPaymentError("The study payment requires exactly one wallet signature.");
  try {
    const tx = VersionedTransaction.deserialize(raw);
    if ((tx.version !== "legacy" && tx.version !== 0) || !Buffer.from(tx.serialize()).equals(raw)) throw Error(invalid);
    return { raw, tx };
  } catch {
    throw new SignedPaymentError(invalid);
  }
}

async function paymentLookupTables(message, connection) {
  const lookups = message.addressTableLookups;
  if (!lookups.length) return [];
  const accounts = await connection.getMultipleAccountsInfo(lookups.map(row => row.accountKey), "finalized");
  return accounts.map((account, index) => {
    if (!account?.owner.equals(AddressLookupTableProgram.programId)) throw new SignedPaymentError("The wallet's devnet address lookup table is unavailable.");
    return new AddressLookupTableAccount({ key: lookups[index].accountKey, state: AddressLookupTableAccount.deserialize(account.data) });
  });
}

function isWalletSetting(ix, seenBudget) {
  const tag = ix.data[0];
  if (ix.programId.equals(ComputeBudgetProgram.programId)) {
    const valid = (tag === 2 && ix.data.length === 5) || (tag === 3 && ix.data.length === 9);
    if (!valid || ix.keys.length || seenBudget.has(tag)) throw new SignedPaymentError("The wallet added an unsupported priority-fee instruction.");
    seenBudget.add(tag);
    return true;
  }
  if (!ix.programId.equals(LIGHTHOUSE)) return false;
  // Borsh variants 2–14 are read-only account assertions, and 15 asserts on the clock.
  // Variant 4 compares two accounts. Memory write/close are outside this set.
  // https://github.com/Jac0xb/lighthouse/blob/main/programs/lighthouse/src/instruction.rs
  const accountCount = tag === 15 ? 0 : tag === 4 ? 2 : 1;
  if (!(tag >= 2 && tag <= 15) || ix.data.length < 3 || ix.keys.length !== accountCount) {
    throw new SignedPaymentError("The wallet added an unsupported Lighthouse instruction.");
  }
  return true;
}

function sameInstruction(actual, expected) {
  return actual.programId.equals(expected.programId) && Buffer.from(actual.data).equals(expected.data) &&
    actual.keys.length === expected.keys.length && actual.keys.every((key, i) => key.pubkey.equals(expected.keys[i].pubkey));
}

export async function verifySignedPayment(order, encoded, connection) {
  const { raw, tx } = decodeSignedPayment(encoded);
  const { message } = tx;
  const payer = message.staticAccountKeys[0];
  if (message.header.numRequiredSignatures !== 1 || !payer?.equals(new PublicKey(order.wallet))) {
    throw new SignedPaymentError("The fee payer must be the wallet that requested this quote.");
  }
  const key = { format: "jwk", key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(payer.toBytes()).toString("base64url") } };
  // The wire bytes after the one-byte count and 64-byte signature are exactly what the wallet signed.
  if (!verify(null, raw.subarray(65), key, tx.signatures[0])) throw new SignedPaymentError("The wallet signature could not be verified. Sign a fresh payment.");

  const addressLookupTableAccounts = await paymentLookupTables(message, connection);
  let actual, keys;
  try {
    keys = message.getAccountKeys({ addressLookupTableAccounts });
    actual = TransactionMessage.decompile(message, { addressLookupTableAccounts });
  } catch {
    throw new SignedPaymentError("The signed payment contains invalid account references.");
  }
  const expected = buildStudyPayment(order, message.recentBlockhash);
  const compiled = expected.compileMessage();
  const writable = new Set(compiled.accountKeys.filter((_, i) => compiled.isAccountWritable(i)).map(pk => pk.toBase58()));
  const seenKeys = new Set();
  for (let i = 0; i < keys.length; i++) {
    const account = keys.get(i).toBase58();
    if (seenKeys.has(account) || message.isAccountWritable(i) !== writable.has(account)) {
      throw new SignedPaymentError("The signed payment changed the quoted account permissions.");
    }
    seenKeys.add(account);
  }
  const seenBudget = new Set();
  const payment = actual.instructions.filter(ix => !isWalletSetting(ix, seenBudget));
  if (payment.length !== expected.instructions.length) throw new SignedPaymentError("The signed payment must contain the quoted transfer and study memo.");
  if (payment.some((ix, i) => !sameInstruction(ix, expected.instructions[i]))) throw new SignedPaymentError("The signed payment instructions differ from the quoted study request.");
  return { signature: bs58.encode(tx.signatures[0]), signed_payment: raw.toString("base64"), blockhash: message.recentBlockhash };
}

export function treasuryReceived(order, receipt) {
  if (order.quote.network !== STUDY_NETWORK) return false;
  const keys = receipt?.transaction?.message?.accountKeys || [];
  const { mint, decimals } = order.quote;
  const metered = order.quote.billing === "metered";
  const receivingOwner = metered ? order.quote.vault : order.treasury;
  const recipient = studyTokenAccount(receivingOwner, mint).toBase58();
  const index = keys.findIndex(k => k.pubkey.toBase58() === recipient);
  if (receipt?.meta?.err !== null || receipt.transaction.signatures[0] !== order.signature || !keys[0]?.signer ||
      keys[0].pubkey.toBase58() !== order.wallet || index < 0) return false;
  const find = list => list?.find(b => b.accountIndex === index && b.mint === mint &&
    b.owner === receivingOwner && (!b.programId || b.programId === TOKEN_PROGRAM_ID.toBase58()) && b.uiTokenAmount.decimals === decimals);
  const pre = find(receipt.meta.preTokenBalances);
  const post = find(receipt.meta.postTokenBalances);
  const newlyCreated = (metered || order.quote.createRecipientAccount === true) && Array.isArray(receipt.meta.preTokenBalances) && !receipt.meta.preTokenBalances.some(b => b.accountIndex === index);
  return (!!pre || newlyCreated) && !!post && BigInt(post.uiTokenAmount.amount) - BigInt(pre?.uiTokenAmount.amount ?? 0) === studyTokenAmount(order.quote);
}

// The signed message is stored before broadcast. Resubmission always has the same signature.
export async function inspectOrBroadcast(connection, order) {
  if (order.quote.network !== STUDY_NETWORK) return "review";
  const receipt = await connection.getParsedTransaction(order.signature, { commitment: "finalized", maxSupportedTransactionVersion: 0 });
  if (receipt) {
    if (!receipt.meta) return "waiting";
    if (receipt.meta.err) return "failed";
    return treasuryReceived(order, receipt) ? "paid" : "review";
  }
  // Recovery only reads the original finalized transfer.
  if (order.status === "review") return "unconfirmed";
  const { value: [status] } = await connection.getSignatureStatuses([order.signature], { searchTransactionHistory: true });
  if (status) return "waiting";
  if (!(await connection.isBlockhashValid(order.blockhash, { commitment: "finalized" })).value) return "unconfirmed";
  // A timeout can mean the transfer landed. Only a finalized receipt authorizes inference.
  try { await connection.sendRawTransaction(Buffer.from(order.signed_payment, "base64"), { maxRetries: 0, preflightCommitment: "confirmed" }); }
  catch { /* A later check distinguishes a finalized receipt from an expired transaction. */ }
  return "waiting";
}
