import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Buffer } from "buffer";

export const STUDY_NETWORK = "devnet";
export const DEFAULT_DEVNET_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const studyTokenAccount = (owner, mint) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true);
export const formatMicros = micros => (micros / 1e6).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");

export function devnetToken(env) {
  const mint = new PublicKey(env.VITE_PAYMENT_MINT || DEFAULT_DEVNET_MINT).toBase58();
  const decimals = Number(env.VITE_TOKEN_DECIMALS || 6);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw Error("Invalid devnet token decimals.");
  return { network: STUDY_NETWORK, mint, decimals, symbol: env.VITE_TOKEN_SYMBOL || "USDC" };
}

export function studyTokenAmount({ network, decimals, amountMicros }) {
  if (network !== STUDY_NETWORK || !Number.isInteger(decimals) || decimals < 0 || decimals > 255 ||
      !Number.isSafeInteger(amountMicros) || amountMicros <= 0) throw Error("Invalid devnet study payment.");
  const scaled = BigInt(amountMicros) * 10n ** BigInt(decimals);
  const amount = scaled / 1000000n;
  if (scaled % 1000000n || amount > 0xffffffffffffffffn) throw Error("Price is outside the token's supported precision.");
  return amount;
}

// Both the wallet and the relay construct this exact message from the immutable quote.
export function buildStudyPayment(order, recentBlockhash) {
  const payer = new PublicKey(order.wallet);
  const amount = studyTokenAmount(order.quote);
  const mint = new PublicKey(order.quote.mint);
  if (payer.equals(new PublicKey(order.treasury))) throw Error("Invalid study payment.");
  const tx = new Transaction({ feePayer: payer, recentBlockhash });
  const recipient = new PublicKey(order.quote.billing === "metered" ? order.quote.vault : order.treasury);
  const account = studyTokenAccount(recipient, mint);
  if (order.quote.billing === "metered") {
    tx.add(createAssociatedTokenAccountIdempotentInstruction(payer, account, recipient, mint),
      SystemProgram.transfer({ fromPubkey: payer, toPubkey: recipient, lamports: order.quote.settlementLamports }));
  } else if (order.quote.createRecipientAccount === true) {
    tx.add(createAssociatedTokenAccountIdempotentInstruction(payer, account, recipient, mint));
  }
  return tx.add(
    createTransferCheckedInstruction(studyTokenAccount(payer, mint), mint, account, payer, amount, order.quote.decimals),
    new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from(
      ["PayStud study", order.id, order.quote.requestHash].filter(Boolean).join(" "), "utf8") }),
  );
}
