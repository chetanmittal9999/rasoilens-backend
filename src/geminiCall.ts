import { config } from './config.js';

/** Gemini answers these when a model is overloaded or the key is briefly rate-limited. */
const BUSY = new Set([429, 503]);
/** Waits before each retry on the same model. */
const RETRY_WAITS_MS = [1500, 3000];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * POSTs a generateContent request to Gemini. When the model is busy it retries with a growing
 * wait, then tries GEMINI_FALLBACK_MODEL once before giving up. Returns the last response,
 * which may still be an error for the caller to report.
 */
export async function callGemini(apiKey: string, model: string, body: string, timeoutMs: number): Promise<Response> {
  const post = (m: string) =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(timeoutMs),
      body,
    });

  let res = await post(model);
  for (const wait of RETRY_WAITS_MS) {
    if (!BUSY.has(res.status)) return res;
    await sleep(wait);
    res = await post(model);
  }
  const fallback = config.GEMINI_FALLBACK_MODEL;
  if (BUSY.has(res.status) && fallback && fallback !== model) res = await post(fallback);
  return res;
}
