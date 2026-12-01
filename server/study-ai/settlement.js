import { createHmac } from "node:crypto";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { createCloseAccountInstruction, createTransferCheckedInstruction, getAccount } from "@solana/spl-token";
import bs58 from "bs58";
import { STUDY_NETWORK, studyTokenAccount, studyTokenAmount } from "../../shared/studyPayment.js";

// A unique authority per purchase can only spend that purchase's temporary accounts.
function vaultSigner(order, secret) {
  if (!secret || order.quote.network !== STUDY_NETWORK) throw Error("The devnet settlement authority is unavailable.");
  const domain = JSON.stringify(["paystud-study-vault-v1", order.id, order.wallet, order.treasury, order.quote.mint]);
  return Keypair.fromSeed(createHmac("sha256", secret).update(domain).digest());
}

async function fee(connection, tx) {
  const { value } = await connection.getFeeForMessage(tx.compileMessage(), "finalized");
  if (!Number.isSafeInteger(value) || value <= 0) throw Error("The devnet settlement fee is unavailable.");
  return value;
}

export async function reserveTerms(connection, order, secret, blockhash) {
  const vault = vaultSigner(order, secret).publicKey;
  const wallet = new PublicKey(order.wallet);
  const probe = new Transaction({ feePayer: vault, recentBlockhash: blockhash }).add(
    SystemProgram.transfer({ fromPubkey: vault, toPubkey: wallet, lamports: 1 }));
  const [networkFee, rent] = await Promise.all([fee(connection, probe), connection.getMinimumBalanceForRentExemption(0, "finalized")]);
  return { vault: vault.toBase58(), settlementLamports: rent + 2 * networkFee };
}

async function signSettlement(connection, order, secret) {
  const { quote, settlement } = order;
  const signer = vaultSigner(order, secret);
  if (signer.publicKey.toBase58() !== quote.vault) throw Error("The saved settlement authority does not match.");
  const wallet = new PublicKey(order.wallet);
  const mint = new PublicKey(quote.mint);
  const source = studyTokenAccount(signer.publicKey, mint);
  const [account, lamports, { blockhash }] = await Promise.all([getAccount(connection, source, "finalized"),
    connection.getBalance(signer.publicKey, "finalized"), connection.getLatestBlockhash("finalized")]);
  if (!account.owner.equals(signer.publicKey) || !account.mint.equals(mint) || account.isFrozen ||
      account.amount < studyTokenAmount(quote) || !Number.isSafeInteger(settlement.chargedMicros) ||
      settlement.chargedMicros < 0 || settlement.chargedMicros > quote.amountMicros) throw Error("The study reserve needs verification.");
  const charged = settlement.chargedMicros ? studyTokenAmount({ ...quote, amountMicros: settlement.chargedMicros }) : 0n;
  const tx = new Transaction({ recentBlockhash: blockhash, feePayer: signer.publicKey });
  for (const [owner, amount] of [[order.treasury, charged], [wallet, account.amount - charged]]) {
    if (amount > 0n) tx.add(createTransferCheckedInstruction(source, mint, studyTokenAccount(owner, mint), signer.publicKey, amount, quote.decimals));
  }
  // Return the token account's rent and all remaining SOL from the fee-paying account.
  tx.add(createCloseAccountInstruction(source, wallet, signer.publicKey));
  const refundSol = amount => SystemProgram.transfer({ fromPubkey: signer.publicKey, toPubkey: wallet, lamports: amount });
  tx.add(refundSol(1));
  const remaining = lamports - await fee(connection, tx);
  if (remaining < 0) throw Error("The devnet settlement fee balance is insufficient.");
  tx.instructions[tx.instructions.length - 1] = refundSol(remaining);
  tx.sign(signer);
  return { signature: bs58.encode(tx.signature), signed: tx.serialize().toString("base64"), blockhash };
}

export async function settleReserve(connection, order, secret, store) {
  if (order.status !== "settling") return order;
  let settlement = order.settlement;
  let replace = !settlement.signature;
  if (settlement.signature) {
    const { value: [status] } = await connection.getSignatureStatuses([settlement.signature], { searchTransactionHistory: true });
    if (status?.confirmationStatus === "finalized") {
      if (status.err) {
        return await store.transition(order, { status: "review", message: "Devnet could not settle this reserve. Keep the receipt for a wallet refund." }) || store.reload(order.id);
      }
      return await store.transition(order, { status: settlement.outcome, settlement: { ...settlement, signed: null, finalized: true },
        message: settlement.message ?? null }) || store.reload(order.id);
    }
    if (status) return order;
    replace = !(await connection.isBlockhashValid(settlement.blockhash, { commitment: "finalized" })).value;
  }
  if (replace) {
    const signed = await signSettlement(connection, order, secret);
    const saved = await store.transition(order, { status: "settling", settlement: { ...settlement, ...signed } });
    if (!saved) return store.reload(order.id);
    order = saved;
    settlement = saved.settlement;
  }
  // Persist the signed split before broadcast. A lost response replays the same signature.
  // Closing the source in the split transaction also makes a second payout impossible.
  try { await connection.sendRawTransaction(Buffer.from(settlement.signed, "base64"), { maxRetries: 3, preflightCommitment: "confirmed" }); }
  catch { /* The next receipt check distinguishes confirmation from blockhash expiry. */ }
  return order;
}
