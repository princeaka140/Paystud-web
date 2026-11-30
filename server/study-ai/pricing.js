import { estimate, unitPrice } from "./estimate.js";
import { STUDY_NETWORK, devnetToken, studyTokenAmount } from "../../shared/studyPayment.js";

const GATEWAY_MODELS_URL = "https://ai-gateway.vercel.sh/v1/models";
const MARKUP_PERCENT = 40;
const ZERO_COST_BASE_MICRO_USD = 800n;
const ceilDiv = (a, b) => (a + b - 1n) / b;
export class PricingError extends Error {}

export function configuredRoute(env) {
  const model = env.AI_GATEWAY_MODEL?.trim();
  if (!model) throw new PricingError("Set AI_GATEWAY_MODEL on the server to enable study generation.");
  const tier = env.AI_GATEWAY_SERVICE_TIER?.trim() || null;
  if (tier && !["flex", "priority"].includes(tier)) throw new PricingError("AI_GATEWAY_SERVICE_TIER must be blank, flex or priority.");
  return { ...devnetToken(env), model, tier };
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
  const tokenLimit = spec.inputTokens + spec.maxOutputTokens;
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
    (!parameters || (parameters.includes("max_tokens") && (parameters.includes("structured_outputs") || entry.tags?.includes("structured-output")))) &&
    spec.inputTokens <= (entry.max_prompt_tokens ?? Infinity) &&
    spec.maxOutputTokens <= (entry.max_completion_tokens ?? entry.max_tokens ?? Infinity) &&
    spec.inputTokens + spec.maxOutputTokens <= (entry.context_length ?? entry.context_window ?? Infinity);
}

export function quoteFromCatalog(spec, selection, entry, endpoints) {
  const { model, tier = null, network, mint, decimals, symbol } = selection;
  if (network !== STUDY_NETWORK) throw new PricingError("Request a new estimate on Solana devnet.");
  if (!entry || entry.id !== model) throw new PricingError("The selected model ID was not found in Vercel AI Gateway.");
  if (!supportsStudy(entry, spec)) throw new PricingError("The configured model must support structured text and the requested token limits.");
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
  // Apply 40% to the estimate before rounding up to the payable token precision.
  const tokenPrecision = 10n ** BigInt(Math.max(0, 6 - decimals));
  const basePicoUsd = costUsd === 0 ? ZERO_COST_BASE_MICRO_USD * 1000000n : BigInt(picoUsd);
  const amountMicros = Number(ceilDiv(basePicoUsd * BigInt(100 + MARKUP_PERCENT), 100000000n * tokenPrecision) * tokenPrecision);
  const quote = { model, provider, tier, network, mint, decimals, symbol, inputTokens: spec.inputTokens, maxOutputTokens: spec.maxOutputTokens,
    modelCostMicros: Math.ceil(picoUsd / 1e6), markupPercent: MARKUP_PERCENT, amountMicros };
  studyTokenAmount(quote);
  return quote;
}

async function fetchPricing(url) {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw Error("Live Vercel pricing is temporarily unavailable.");
  return response.json();
}

export async function liveEstimate(spec, env, selection = configuredRoute(env)) {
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
  return quoteFromCatalog(spec, selection, entry, endpoints);
}
