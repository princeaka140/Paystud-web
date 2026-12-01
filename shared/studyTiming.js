// The deployed Node function has this maximum duration in vercel.json.
export const STUDY_FUNCTION_MS = 300_000;
export const STUDY_GENERATION_MS = 240_000;
export const STUDY_RECEIPT_GRACE_MS = 30_000;

export function remainingGenerationMs(requestStartedAt, now = Date.now()) {
  const deadline = requestStartedAt + STUDY_FUNCTION_MS - STUDY_RECEIPT_GRACE_MS;
  return Math.max(0, Math.min(STUDY_GENERATION_MS, deadline - now));
}
