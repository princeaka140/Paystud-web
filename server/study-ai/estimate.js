// Gateway prices are USD per listed unit. A missing price is different from a published zero.
export function unitPrice(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return NaN;
  const price = Number(value);
  return Number.isFinite(price) && price >= 0 ? price : NaN;
}

function variantPrice(rows, attributes, costKey, fallback) {
  let best = null;
  let specificity = -1;
  for (const row of rows ?? []) {
    const keys = Object.keys(row).filter(key => key !== costKey);
    if (keys.length <= specificity || !keys.every(key =>
      attributes[key] != null && String(attributes[key]).toLowerCase() === String(row[key]).toLowerCase())) continue;
    best = row;
    specificity = keys.length;
  }
  return best ? best[costKey] : fallback;
}

export function estimate(pricing, input = {}) {
  if (!pricing || !Object.keys(pricing).length) return null;
  const { tier, inputTokens = 0, outputTokens = 0, searches = 0, durationSeconds = 0,
    characters = 0, realtimeSeconds = 0, messages = 0, requests = 0 } = input;
  if (tier && !pricing.service_tiers?.[tier]) return null;
  const p = tier ? { ...pricing, ...pricing.service_tiers[tier] } : pricing;
  const counts = [inputTokens, outputTokens, searches, characters, messages, requests, input.n ?? 1];
  if (!counts.every(n => Number.isSafeInteger(n) && n >= 0) ||
      ![durationSeconds, realtimeSeconds].every(n => Number.isFinite(n) && n >= 0)) return null;

  let total = 0;
  let priced = false;
  function add(units, rate) {
    if (units === 0) return;
    total += units * unitPrice(rate);
    priced = true;
  }
  add(inputTokens, p.input);
  add(outputTokens, p.output);
  add(searches / 1000, p.web_search);
  add(characters, p.speech_input_character_cost ?? (inputTokens ? undefined : p.input));
  add(realtimeSeconds, p.realtime_session_duration_cost_per_second);
  add(requests, p.request);
  if (messages || (realtimeSeconds && p.realtime_client_message_cost != null)) {
    add(messages || Math.ceil((inputTokens + outputTokens) / 1000), p.realtime_client_message_cost);
  }

  const imageRows = p.image_dimension_quality_pricing;
  const { size, quality, style, operation, resolution, mode, audio } = input;
  const imageRequested = input.n != null || [size, quality, style, operation].some(v => v != null);
  if (imageRequested || (!priced && !durationSeconds && (imageRows?.length || p.image != null))) {
    // A flat price applies when the model does not publish a table of variants.
    const perImage = variantPrice(imageRows, { size: size ?? "default", quality, style, operation },
      "cost", imageRows?.length ? undefined : p.image);
    add(input.n ?? 1, perImage);
  }
  if (durationSeconds) {
    if (p.video_duration_pricing?.length) {
      add(durationSeconds, variantPrice(p.video_duration_pricing, { resolution, mode, audio }, "cost_per_second"));
    } else {
      add(durationSeconds, p.transcription_duration_cost_per_second);
    }
  }

  // Preserve sub-microdollar costs. The wallet quote rounds upward after summing usage.
  return priced && Number.isFinite(total) ? total : null;
}
