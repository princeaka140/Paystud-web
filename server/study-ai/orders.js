import { StudyGenerationError, StudyInputError, generationFailureMessage, hasStudyContent, requestSpec } from "./materials.js";
import { PricingError, coversGenerationRetry, usageChargeMicros } from "./pricing.js";
import { STUDY_NETWORK } from "../../shared/studyPayment.js";
import { STUDY_FUNCTION_MS, STUDY_RECEIPT_GRACE_MS } from "../../shared/studyTiming.js";

export const reviewMessage = "This paid request needs review. Keep the receipt and request ID for reconciliation.";
export class RecoveryError extends Error {}
const startedTooLongAgo = order => Date.now() - Date.parse(order.started_at) > STUDY_FUNCTION_MS + STUDY_RECEIPT_GRACE_MS;

// transition() is a database compare-and-set on the original status. Only its winner
// owns the one paid model call, across simultaneous requests and server instances.
export async function advanceOrder(order, services) {
  if (order.quote.network !== STUDY_NETWORK) return order;
  const { transition, reload, inspect, price } = services;
  const move = async changes => (await transition(order, changes)) || reload(order.id);
  if (order.status === "settling") return services.settle(order);
  if (order.status === "review" && order.usage?.awaitingMeter && order.quote.billing === "metered") {
    return settleGeneration(order, order.result, order.usage, order.usage.failureMessage, services);
  }
  if (order.status === "running" && startedTooLongAgo(order)) return move({ status: "review", message: "Payment confirmed. Generation ended without a saved result." });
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
  let spec;
  try { spec = await requestSpec(order.kind, order.prompt, order.quote.activityFormat ?? "equations"); }
  catch (error) {
    if (!(error instanceof StudyInputError)) throw error;
    if (order.quote.billing === "metered") return settleGeneration(order, null, { inputTokens: 0, outputTokens: 0 }, error.message, services);
    return move({ status: "review", message: "Payment confirmed. " + error.message, signed_payment: null,
      usage: { errorType: "StudyInputError", gatewayCostUsd: "0" } });
  }
  let current;
  try {
    current = await price(spec, order.quote);
  } catch (error) {
    if (!(error instanceof PricingError)) throw error;
    if (order.quote.billing === "metered") return settleGeneration(order, null, { inputTokens: 0, outputTokens: 0 }, "The model became unavailable before generation.", services);
    return move({ status: "review", signed_payment: null, message: "Payment was received, but the purchased model no longer has a verified price. Keep this receipt for a refund." });
  }
  if (!covered(order, current)) {
    if (order.quote.billing === "metered") return settleGeneration(order, null, { inputTokens: 0, outputTokens: 0 }, "The model's required reserve changed before generation.", services);
    return move({ status: "review", signed_payment: null, message: "The payment was received, but pricing changed beyond its reserve. Keep this receipt for a refund." });
  }
  if (services.hasGenerationTime?.() === false) return order;
  const claimed = await transition(order, { status: "running", started_at: new Date().toISOString(), signed_payment: null, message: null });
  if (!claimed) return reload(order.id);
  return finishGeneration(claimed, spec, services);
}

export function canRetryGeneration(order) {
  return order.status === "review" && order.quote.billing !== "metered" && order.quote.network === STUDY_NETWORK && !!order.signature &&
    !order.recovery_started_at && !order.result && (!!order.started_at || order.usage?.errorType === "StudyInputError");
}

export async function retryGeneration(order, input, services) {
  if (!canRetryGeneration(order)) return order;
  const spec = await requestSpec(order.kind, input, order.quote.activityFormat ?? "equations");
  if (await services.inspect(order) !== "paid") throw new RecoveryError("The original devnet payment could not be confirmed. Keep this receipt for review.");
  const price = await services.retryPrice(spec, order.quote);
  if (!coversGenerationRetry(order.quote, order.usage?.gatewayCostUsd, price)) {
    throw new RecoveryError("This purchase needs a usage check before another generation. Keep this receipt for support.");
  }
  if (services.hasGenerationTime?.() === false) throw new RecoveryError("Payment verification took too long. Retry generation with this receipt.");
  const claimed = await services.transition(order, { status: "running", prompt: spec.prompt,
    title: spec.prompt.slice(0, 72), message: null, signed_payment: null });
  if (!claimed) return services.reload(order.id);
  // A variable-price catalog entry can narrow an unrestricted route to one priced provider.
  return finishGeneration({ ...claimed, quote: { ...claimed.quote, provider: price.provider } }, spec, services);
}

async function finishGeneration(order, spec, services) {
  const { generate, transition, reload } = services;
  const recordUsage = usage => order.recovery_started_at && order.usage ? { ...usage, previousAttempt: order.usage } : usage;
  let output;
  try {
    output = await generate(order, spec);
  } catch (error) {
    const detail = error instanceof StudyGenerationError ? error.message : "The study service could not finish generation.";
    if (order.quote.billing === "metered") return settleGeneration(order, null, error.usage, detail, services);
    const message = "Payment confirmed. " + detail + (order.recovery_started_at ? " Keep this receipt for support." : "");
    return (await transition(order, { status: "review", message, usage: recordUsage(error.usage || null) })) || reload(order.id);
  }
  if (order.quote.billing === "metered") return settleGeneration(order, output.result, output.usage, null, services);
  // A database outage after inference must never cause another Gateway call.
  const finished = { status: "complete", result: output.result, usage: recordUsage(output.usage), prompt: null,
    title: order.kind === "simulation" ? output.result.title : order.title, message: null };
  try {
    return (await transition(order, finished)) || reload(order.id);
  } catch {
    return (await transition(order, finished)) || reload(order.id);
  }
}

async function settleGeneration(order, result, usage, failureMessage, services) {
  usage = await services.resolveUsage(usage ?? {});
  let chargedMicros;
  try { chargedMicros = usageChargeMicros(order.quote, usage); }
  catch (error) { if (!(error instanceof PricingError)) throw error; }
  if (chargedMicros === undefined || chargedMicros > order.quote.amountMicros) {
    if (order.status === "review") return order;
    return await services.transition(order, { status: "review", result: result ?? null,
      usage: { ...usage, awaitingMeter: true, failureMessage },
      message: "The devnet reserve is held while token usage is verified. Check this receipt for settlement." }) || services.reload(order.id);
  }
  const settlement = { chargedMicros, refundMicros: order.quote.amountMicros - chargedMicros,
    outcome: result ? "complete" : "review", message: failureMessage || null };
  const pending = await services.transition(order, { status: "settling", result: result ?? null, usage: { ...usage, awaitingMeter: false },
    title: order.kind === "simulation" && result ? result.title : order.title, settlement, message: null });
  return pending ? services.settle(pending) : services.reload(order.id);
}

export function publicQuote(quote) {
  const { amountMicros, inputTokens, maxOutputTokens, symbol, network, mint, decimals, requestHash } = quote;
  const base = { amountMicros, inputTokens, symbol, network, mint, decimals, requestHash };
  if (quote.billing !== "metered") return { ...base, maxOutputTokens };
  return { ...base, billing: quote.billing, estimatedMicros: quote.estimatedMicros, estimatedOutputTokens: quote.estimatedOutputTokens,
    vault: quote.vault, settlementLamports: quote.settlementLamports };
}

export function publicOrder(row, withResult = false) {
  const view = { id: row.id, title: row.title, kind: row.kind, status: row.status, wallet: row.wallet, treasury: row.treasury, quote: publicQuote(row.quote),
    createdAt: row.created_at, expiresAt: row.expires_at, signature: row.signature, message: row.message };
  if (withResult && row.status === "complete") view.result = row.result;
  if (row.quote.billing === "metered" && row.settlement) {
    const { chargedMicros, refundMicros, finalized = false, signature } = row.settlement;
    view.settlement = { chargedMicros, refundMicros, finalized, signature };
    if (withResult && row.usage) view.tokens = { input: row.usage.inputTokens, output: row.usage.outputTokens };
  }
  if (withResult && row.status === "review" && row.kind === "simulation" && row.usage &&
      row.message?.startsWith("Payment confirmed. The model did not return a usable simulation.")) {
    view.message = "Payment confirmed. " + generationFailureMessage(row.kind, row.usage) +
      (row.recovery_started_at ? " Keep this receipt for support." : "");
  }
  if (withResult && row.status === "review" && row.kind === "flashcards" && row.settlement?.finalized &&
      (row.usage?.outputIssue === "schema" || row.usage?.errorType === "ZodError") &&
      row.prompt && !hasStudyContent(row.prompt, row.kind)) {
    view.message = "No deck was generated from this input. Start a new request with a study topic or paste your notes.";
  }
  if (withResult && canRetryGeneration(row)) {
    view.retryInput = hasStudyContent(row.prompt, row.kind) ? row.prompt : "";
    if (view.message === reviewMessage) view.message = "Payment confirmed. This request finished without a saved result.";
  }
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
