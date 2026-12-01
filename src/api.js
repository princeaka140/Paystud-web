import { Buffer } from "buffer";
import { getMessagingSession, signInForMessaging } from "./messagingAuth.js";
import { buildStudyPayment } from "../shared/studyPayment.js";

export async function studySession(wallet, interactive = true) {
  const address = wallet.publicKey?.toBase58();
  if (!address) throw Error("Connect your wallet first.");
  const existing = await getMessagingSession(address);
  if (existing || !interactive) return existing;
  return signInForMessaging(wallet, address, "Sign in to PayStud to access your study materials and request AI price estimates. Purchases require a separate payment approval.");
}

export async function studyRequest(session, wallet, action, fields = {}) {
  const response = await fetch("/api/study-ai", {
    method: "POST", headers: { "Content-Type": "application/json", ...(session && { Authorization: "Bearer " + session.access_token }) },
    body: JSON.stringify({ ...fields, wallet, action }), cache: "no-store",
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    const fallback = action === "quote"
      ? `The study service could not return a price estimate (HTTP ${response.status}).`
      : "The AI study service could not be reached. Check your existing requests before paying again.";
    const error = new Error(body?.error || fallback);
    error.code = body?.code;
    throw error;
  }
  return body;
}

export async function approveStudyPayment(wallet, order, blockhash) {
  if (wallet.publicKey?.toBase58() !== order.wallet || !wallet.signTransaction) throw Error("Connect a wallet that supports transaction signing.");
  const transaction = buildStudyPayment(order, blockhash);
  const signed = await wallet.signTransaction(transaction);
  return Buffer.from(signed.serialize()).toString("base64");
}
