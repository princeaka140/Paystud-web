import { estimate, unitPrice } from "./estimate.js";
import { STUDY_NETWORK, devnetToken, studyTokenAmount } from "../../shared/studyPayment.js";

const GATEWAY_MODELS_URL = "https://ai-gateway.vercel.sh/v1/models";
const MARKUP_PERCENT = 40;
const DEFAULT_BASE_PRICE_USD = "0.0008";
const ceilDiv = (a, b) => (a + b - 1n) / b;
export class PricingError extends Error {}

// Both sides share one bundle. Round only the final charge, at the mint's payment precision.
export function usageChargeMicros(quote, usage) {
  const { inputTokens, outputTokens } = usage ?? {};
  if (![inputTokens, outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new PricingError("Verified input and output token counts are required for billing.");
  }
  const units = BigInt(inputTokens) * 2n > BigInt(outputTokens) ? BigInt(inputTokens) * 2n : BigInt(outputTokens);
  const precision = 10n ** BigInt(Math.max(0, 6 - quote.decimals));
  const amount = Number(ceilDiv(units * BigInt(quote.basePicoUsd) * BigInt(100 + MARKUP_PERCENT),
    2000n * 100000000n * precision) * precision);
  if (!Number.isSafeInteger(amount)) throw new PricingError("This charge exceeds the token's supported precision.");
  return amount;
}

export function configuredRoute(env) {
  const model = env.AI_GATEWAY_MODEL?.trim();
  if (!model) throw new PricingError("Set AI_GATEWAY_MODEL on the server to enable study generation.");
  if (!/^[^/\s]+\/[^/\s]+$/.test(model)) throw new PricingError("Use the full Gateway model ID in publisher/model format.");
  const tier = env.AI_GATEWAY_SERVICE_TIER?.trim() || null;
  if (tier && !["flex", "priority"].includes(tier)) throw new PricingError("AI_GATEWAY_SERVICE_TIER must be blank, flex or priority.");
  return { ...devnetToken(env), model, tier };
}

function basePricePicoUsd(value = DEFAULT_BASE_PRICE_USD) {
  let usd = String(value).trim() || DEFAULT_BASE_PRICE_USD;
  if (!/^(?:\d+(?:\.\d{0,12})?|\.\d{1,12})$/.test(usd)) {
    throw new PricingError("STUDY_AI_BASE_PRICE_USD must be a nonnegative USD decimal with up to 12 decimal places.");
  }
  if (!/[1-9]/.test(usd)) usd = DEFAULT_BASE_PRICE_USD;
  const [whole, fraction = ""] = usd.split(".");
  return BigInt(whole || "0") * 1000000000000n + BigInt(fraction.padEnd(12, "0"));
}

function walletQuote(spec, selection, provider, basePicoUsd) {
  const { model, tier = null, network, mint, decimals, symbol } = selection;
  if (network !== STUDY_NETWORK) throw new PricingError("Request a new estimate on Solana devnet.");
  const tokenPrecision = 10n ** BigInt(Math.max(0, 6 - decimals));
  const amountMicros = Number(ceilDiv(basePicoUsd * BigInt(100 + MARKUP_PERCENT), 100000000n * tokenPrecision) * tokenPrecision);
  const quote = { model, provider, tier, network, mint, decimals, symbol, inputTokens: spec.inputTokens,
    maxOutputTokens: spec.maxOutputTokens, markupPercent: MARKUP_PERCENT, amountMicros };
  studyTokenAmount(quote);
  return quote;
}

export async function estimateStudyPrice(spec, env, receipt) {
  if (!receipt || receipt.billing === "metered") return meteredQuote(spec, env, receipt);
  if (receipt.fixedPrice === true) return receipt;
  if (receipt && receipt.model !== env.AI_GATEWAY_MODEL?.trim()) {
    // A legacy purchase of a different model predates the configured flat rate.
    return liveEstimate(spec, env, receipt);
  }
  const selection = receipt ?? configuredRoute(env);
  const base = basePricePicoUsd(env.STUDY_AI_BASE_PRICE_USD);
  return { ...walletQuote(spec, selection, selection.provider ?? null, base), fixedPrice: true };
}

async function meteredQuote(spec, env, receipt) {
  const selection = receipt ?? configuredRoute(env);
  const base = receipt ? BigInt(receipt.basePicoUsd) : basePricePicoUsd(env.STUDY_AI_BASE_PRICE_USD);
  const { entry, endpoints } = await modelPricing(selection);
  const context = entry?.context_window ?? entry?.context_length;
  if (!Number.isSafeInteger(context) || context < 1) throw new PricingError("The model's context window could not be verified before payment.");
  const maxInput = Math.min(context, entry.max_prompt_tokens ?? context);
  const maxOutput = Math.min(context, entry.max_completion_tokens ?? entry.max_tokens ?? context);
  if (![maxInput, maxOutput].every(n => Number.isSafeInteger(n) && n > 0)) throw new PricingError("The model's token capacity is unavailable.");
  // Price the most expensive input/output mix per bundle across the full context.
  // Fixed per-request provider fees cannot be covered by a proportional token tariff.
  const sample = { inputTokens: 1000, maxOutputTokens: 2000, pricingContext: context, metered: true, activityFormat: spec.activityFormat };
  const priced = quoteFromCatalog(sample, selection, entry, endpoints);
  if (BigInt(priced.modelCostMicros) * 1000000n > base) throw new PricingError("The configured study rate does not cover this model. Choose a lower-cost model or update the rate.");
  const quote = { ...selection, provider: priced.provider, billing: "metered", basePicoUsd: base.toString(),
    inputTokens: Math.min(spec.estimatedInputTokens, maxInput), estimatedOutputTokens: Math.min(2000, maxOutput) };
  quote.estimatedMicros = usageChargeMicros(quote, { inputTokens: quote.inputTokens, outputTokens: quote.estimatedOutputTokens });
  // No application output cap is sent. Reserving the native envelope also covers reasoning and provider-added input.
  quote.amountMicros = usageChargeMicros(quote, { inputTokens: maxInput, outputTokens: maxOutput });
  studyTokenAmount(quote);
  return quote;
}

// A replacement uses the original payment. Unknown previous spend can only cover a free model call.
export function coversGenerationRetry(quote, previousCostUsd, nextPrice) {
  if (nextPrice.model !== quote.model || (quote.provider && nextPrice.provider !== quote.provider) ||
      (nextPrice.tier ?? null) !== (quote.tier ?? null) || nextPrice.network !== STUDY_NETWORK || quote.network !== nextPrice.network ||
      nextPrice.mint !== quote.mint || nextPrice.decimals !== quote.decimals ||
      !Number.isSafeInteger(nextPrice.modelCostMicros) || nextPrice.modelCostMicros < 0 ||
      !Number.isSafeInteger(quote.amountMicros) || quote.amountMicros <= 0) return false;
  if (nextPrice.modelCostMicros === 0) return true;
  const previousMicros = Math.ceil(unitPrice(previousCostUsd) * 1e6);
  if (!Number.isSafeInteger(previousMicros)) return false;
  const total = BigInt(previousMicros) + BigInt(nextPrice.modelCostMicros);
  return total * BigInt(100 + MARKUP_PERCENT) <= BigInt(quote.amountMicros) * 100n;
}

// Include reachable context bands and any more expensive cached or reasoning tokens.
function textRates(pricing, tokenLimit, inputKey, outputKey) {
  function rate(key, optional = false) {
    let ceiling = unitPrice(optional && pricing[key] === undefined ? 0 : pricing[key]);
    for (const row of pricing[key + "_tiers"] ?? []) {
      const minimum = unitPrice(row.min ?? 0);
      if (!Number.isFinite(minimum)) return NaN;
      if (minimum <= tokenLimit) ceiling = Math.max(ceiling, unitPrice(row.cost));
    }
    return ceiling;
  }
  return {
    input: Math.max(rate(inputKey), rate("input_cache_read", true), rate("input_cache_write", true)),
    output: rate(outputKey) + rate("internal_reasoning", true),
    request: rate("request", true),
  };
}

function usageEstimate(p, spec, tier, regions, inputKey, outputKey) {
  const tierPricing = tier && p?.service_tiers?.[tier];
  if (!p || (tier && !Object.keys(tierPricing ?? {}).length)) return null;
  const tokenLimit = spec.pricingContext ?? spec.inputTokens + spec.maxOutputTokens;
  const usage = { inputTokens: spec.inputTokens, outputTokens: spec.maxOutputTokens, requests: 1, tier };
  const base = textRates(p, tokenLimit, inputKey, outputKey);
  let maximum = 0;
  for (const region of [{}, ...regions]) {
    const prices = { ...p, ...region };
    const regional = textRates(prices, tokenLimit, inputKey, outputKey);
    if (tier) {
      const regionalTier = region.service_tiers?.[tier];
      const selected = textRates({ ...prices, ...tierPricing, ...regionalTier }, tokenLimit, inputKey, outputKey);
      // Where the region only publishes standard rates, reserve its published
      // regional uplift on the selected service tier as well.
      if (!regionalTier) {
        for (const key of Object.keys(selected)) {
          if (regional[key] > base[key]) selected[key] = base[key] > 0
            ? Math.max(regional[key], selected[key] * regional[key] / base[key])
            : selected[key] + regional[key];
        }
      }
      regional.service_tiers = { [tier]: selected };
    }
    const usd = estimate(regional, usage);
    if (spec.metered && (regional.service_tiers?.[tier] ?? regional).request !== 0) return null;
    const peak = prices.peak_pricing == null ? 1 : unitPrice(prices.peak_pricing.multiplier);
    if (usd === null || !Number.isFinite(peak) || peak <= 0) return null;
    maximum = Math.max(maximum, usd * Math.max(1, peak));
  }
  return Number.isFinite(maximum) ? maximum : null;
}

function supportsStudy(entry, spec) {
  const parameters = entry.supported_parameters;
  return (!entry.type || entry.type === "language") && !(entry.status < 0) &&
    (!entry.modalities?.output || entry.modalities.output.includes("text")) &&
    (!parameters || ((spec.metered || parameters.includes("max_tokens")) &&
      (spec.activityFormat === "html" || parameters.includes("structured_outputs") || entry.tags?.includes("structured-output")))) &&
    (spec.metered || (spec.inputTokens <= (entry.max_prompt_tokens ?? Infinity) &&
    spec.maxOutputTokens <= (entry.max_completion_tokens ?? entry.max_tokens ?? Infinity) &&
    spec.inputTokens + spec.maxOutputTokens <= (entry.context_length ?? entry.context_window ?? Infinity)));
}

export function quoteFromCatalog(spec, selection, entry, endpoints) {
  const { model, tier = null, network } = selection;
  if (network !== STUDY_NETWORK) throw new PricingError("Request a new estimate on Solana devnet.");
  if (!entry || entry.id !== model) throw new PricingError("The selected model ID was not found in Vercel AI Gateway.");
  if (!supportsStudy(entry, spec)) throw new PricingError("The configured model does not support the requested study output.");
  let costUsd = usageEstimate(entry.pricing, spec, tier, Object.values(entry.pricing?.regional ?? {}), "input", "output");
  if (costUsd === null) throw new PricingError("Vercel has not published complete token prices for this model and service tier.");
  let provider = selection.provider ?? null;
  if (entry.pricing.varies_by_provider || provider) {
    // Vercel flags these catalog prices as provider-dependent. Bind the payment to
    // an explicitly priced provider so Gateway cannot route it to a costlier one.
    const providers = new Map();
    for (const endpoint of endpoints ?? []) {
      const name = endpoint.provider_name;
      if (!name || (provider && name !== provider) || !supportsStudy(endpoint, spec)) continue;
      const regions = (endpoint.inference_regions ?? []).map(region => region.pricing ?? {});
      const cost = usageEstimate(endpoint.pricing, spec, tier, regions, "prompt", "completion");
      const previous = providers.get(name);
      providers.set(name, cost === null || previous === null ? null : Math.max(cost, previous ?? 0));
    }
    const options = [...providers].filter(([, cost]) => cost !== null).sort((a, b) => a[1] - b[1]);
    if (!options.length) throw new PricingError("A live provider price is unavailable for the selected model and tier.");
    provider = options[0][0];
    costUsd = Math.max(costUsd, options[0][1]);
  }
  const picoUsd = Math.ceil(costUsd * 1e12);
  if (!Number.isSafeInteger(picoUsd)) throw new PricingError("The model cost exceeds the supported payment range.");
  const base = costUsd === 0 ? basePricePicoUsd() : BigInt(picoUsd);
  return { ...walletQuote(spec, selection, provider, base), modelCostMicros: Math.ceil(picoUsd / 1e6) };
}

async function fetchPricing(url) {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw Error("Live Vercel pricing is temporarily unavailable.");
  return response.json();
}

async function modelPricing(selection) {
  const parts = selection.model?.split("/") ?? [];
  if (parts.length !== 2 || parts.some(p => !p || p === "." || p === "..")) {
    throw new PricingError("Use the full Gateway catalog model ID in provider/model format.");
  }
  const catalog = await fetchPricing(GATEWAY_MODELS_URL);
  const entry = catalog.data?.find(item => item.id === selection.model);
  let endpoints;
  if (entry && (entry.pricing?.varies_by_provider || selection.provider)) {
    const path = parts.map(encodeURIComponent).join("/");
    const details = await fetchPricing(`${GATEWAY_MODELS_URL}/${path}/endpoints`);
    if (details.data?.id === selection.model) endpoints = details.data.endpoints;
  }
  return { entry, endpoints };
}

export async function liveEstimate(spec, env, selection = configuredRoute(env)) {
  const { entry, endpoints } = await modelPricing(selection);
  return quoteFromCatalog({ ...spec, maxOutputTokens: spec.maxOutputTokens ?? spec.legacyMaxOutputTokens }, selection, entry, endpoints);
}
