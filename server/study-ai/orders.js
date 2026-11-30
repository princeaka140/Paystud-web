import { requestSpec } from "./materials.js";
import { PricingError } from "./pricing.js";
import { STUDY_NETWORK } from "../../shared/studyPayment.js";

export const reviewMessage = "This paid request needs review. Keep the receipt and request ID for reconciliation.";
const startedTooLongAgo = order => Date.now() - Date.parse(order.started_at) > 3 * 60_000;

// transition() is a database compare-and-set on the original status. Only its winner
// owns the one paid model call, across simultaneous requests and server instances.
export async function advanceOrder(order, services) {
  if (order.quote.network !== STUDY_NETWORK) return order;
  const { transition, reload, inspect, price, generate } = services;
  const move = async changes => (await transition(order, changes)) || reload(order.id);
  if (order.status === "running" && startedTooLongAgo(order)) return move({ status: "review", message: reviewMessage });
  if (!["submitted", "unconfirmed"].includes(order.status)) return order;
  const payment = await inspect(order);
  if (payment === "waiting") return order;
  if (payment === "failed") return move({ status: "failed", signed_payment: null, message: "The transfer failed on-chain. No AI generation was started." });
  if (payment === "unconfirmed") {
    // A later receipt can still resolve an RPC history gap, without another payment.
    if (order.status === "unconfirmed") return order;
    return move({ status: "unconfirmed", message: "The signed transaction expired without a confirmed receipt. Check the original signature before making another purchase." });
  }
  if (payment !== "paid") return move({ status: "review", message: "The receipt needs reconciliation before generation." });
  const spec = await requestSpec(order.kind, order.prompt);
  let current;
  try {
    current = await price(spec, order.quote);
  } catch (error) {
    if (!(error instanceof PricingError)) throw error;
    return move({ status: "review", signed_payment: null, message: "Payment was received, but the purchased model no longer has a verified price. Keep this receipt for a refund." });
  }
  if (!covered(order, current)) {
    return move({ status: "review", signed_payment: null, message: "The payment was received, but pricing changed beyond its reserve. Keep this receipt for a refund." });
  }
  const claimed = await transition(order, { status: "running", started_at: new Date().toISOString(), signed_payment: null });
  if (!claimed) return reload(order.id);
  let output;
  try {
    output = await generate(claimed, spec);
  } catch (error) {
    const usage = error.usage || null;
    return (await transition(claimed, { status: "review", message: reviewMessage, usage })) || reload(order.id);
  }
  // A database outage after inference must never cause another Gateway call.
  const finished = { status: "complete", result: output.result, usage: output.usage, prompt: null,
    title: order.kind === "simulation" ? output.result.title : order.title, message: null };
  try {
    return (await transition(claimed, finished)) || reload(order.id);
  } catch {
    return (await transition(claimed, finished)) || reload(order.id);
  }
}

export function publicQuote({ amountMicros, inputTokens, maxOutputTokens, symbol, network, mint, decimals, requestHash }) {
  return { amountMicros, inputTokens, maxOutputTokens, symbol, network, mint, decimals, requestHash };
}

export function publicOrder(row, withResult = false) {
  const view = { id: row.id, title: row.title, kind: row.kind, status: row.status, wallet: row.wallet, treasury: row.treasury, quote: publicQuote(row.quote),
    createdAt: row.created_at, expiresAt: row.expires_at, signature: row.signature, message: row.message };
  if (withResult && row.status === "complete") view.result = row.result;
  if (row.status === "quoted") {
    view.status = "expired";
    view.message = "Request a fresh live estimate before paying.";
  }
  if (row.quote.network !== STUDY_NETWORK && ["quoted", "submitted", "unconfirmed", "running"].includes(row.status)) {
    view.status = row.signature ? "review" : "expired";
    view.message = row.signature ? "This payment used an earlier network. Keep its original receipt for reconciliation." : "Start a new request for a devnet price.";
  }
  return view;
}
export function covered(order, current) {
  const { model, provider, tier, amountMicros, network, mint, decimals } = order.quote;
  return network === STUDY_NETWORK && current.network === network && current.mint === mint && current.decimals === decimals &&
    !!model && current.model === model && (current.provider ?? null) === (provider ?? null) &&
    (current.tier ?? null) === (tier ?? null) && Number.isSafeInteger(amountMicros) && amountMicros >= 0 &&
    Number.isSafeInteger(current.amountMicros) && current.amountMicros >= 0 && current.amountMicros <= amountMicros;
}
