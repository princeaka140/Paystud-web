import { Connection, PublicKey, Transaction, clusterApiUrl } from "@solana/web3.js";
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

export function verifySignedPayment(order, encoded) {
  if (typeof encoded !== "string" || encoded.length > 1644 || !/^[A-Za-z0-9+/]+=*$/.test(encoded)) throw Error("Invalid signed payment.");
  const raw = Buffer.from(encoded, "base64");
  const tx = Transaction.from(raw);
  const expected = buildStudyPayment(order, tx.recentBlockhash);
  if (raw.length > 1232 || !tx.signature || !tx.serializeMessage().equals(expected.serializeMessage()) || !tx.verifySignatures()) throw Error("The wallet signature or payment differs from the quote.");
  return { signature: bs58.encode(tx.signature), signed_payment: raw.toString("base64"), blockhash: tx.recentBlockhash };
}

export function treasuryReceived(order, receipt) {
  if (order.quote.network !== STUDY_NETWORK) return false;
  const keys = receipt?.transaction?.message?.accountKeys || [];
  const { mint, decimals } = order.quote;
  const recipient = studyTokenAccount(order.treasury, mint).toBase58();
  const index = keys.findIndex(k => k.pubkey.toBase58() === recipient);
  if (receipt?.meta?.err !== null || receipt.transaction.signatures[0] !== order.signature || !keys[0]?.signer ||
      keys[0].pubkey.toBase58() !== order.wallet || index < 0) return false;
  const find = list => list?.find(b => b.accountIndex === index && b.mint === mint &&
    b.owner === order.treasury && (!b.programId || b.programId === TOKEN_PROGRAM_ID.toBase58()) && b.uiTokenAmount.decimals === decimals);
  const pre = find(receipt.meta.preTokenBalances);
  const post = find(receipt.meta.postTokenBalances);
  return !!pre && !!post && BigInt(post.uiTokenAmount.amount) - BigInt(pre.uiTokenAmount.amount) === studyTokenAmount(order.quote);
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
  const { value: [status] } = await connection.getSignatureStatuses([order.signature], { searchTransactionHistory: true });
  if (status) return "waiting";
  if (!(await connection.isBlockhashValid(order.blockhash, { commitment: "finalized" })).value) return "unconfirmed";
  // A timeout can mean the transfer landed. Only a finalized receipt authorizes inference.
  try { await connection.sendRawTransaction(Buffer.from(order.signed_payment, "base64"), { maxRetries: 0, preflightCommitment: "confirmed" }); }
  catch { /* A later check distinguishes a finalized receipt from an expired transaction. */ }
  return "waiting";
}
