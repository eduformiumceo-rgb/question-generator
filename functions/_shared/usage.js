/**
 * usage.js - counts the tokens a request really spent, so cost per paper comes from real data, not estimates.
 *
 * Gemini replies carry `usageMetadata`. Each request gets its own counter (never a module-level one: a Worker
 * isolate serves many requests at once). Thinking tokens are billed as output, so they are kept apart but summed in the estimate.
 */
// gemini-3.6-flash standard paid rate, USD per 1M tokens (https://ai.google.dev/pricing). Update here if the rate changes.
export const PRICE_IN_PER_M = 1.5;
export const PRICE_OUT_PER_M = 7.5;

export const withUsage = (env) => ({ ...env, __usage: { calls: 0, input: 0, output: 0, thinking: 0 } });

/** Adds one provider reply to the request's counter. Safe to call with anything. */
export function addUsage(env, data) {
  const c = env?.__usage, u = data?.usageMetadata;
  if (!c || !u) return;
  c.calls += 1;
  c.input += Number(u.promptTokenCount) || 0;
  c.output += Number(u.candidatesTokenCount) || 0;
  c.thinking += Number(u.thoughtsTokenCount) || 0;
}

export function usageSummary(env) {
  const c = env?.__usage || { calls: 0, input: 0, output: 0, thinking: 0 };
  const estUsd = (c.input * PRICE_IN_PER_M + (c.output + c.thinking) * PRICE_OUT_PER_M) / 1e6;
  return { aiCalls: c.calls, inputTokens: c.input, outputTokens: c.output, thinkingTokens: c.thinking, estUsd: Math.round(estUsd * 10000) / 10000 };
}

/** One structured log line per request: search the Cloudflare logs for "gen_usage" to total real spend. */
export function logUsage(event, env, extra = {}) {
  try { console.log(JSON.stringify({ event: "gen_usage", kind: event, ...usageSummary(env), ...extra })); } catch { /* logging must never break a request */ }
}
