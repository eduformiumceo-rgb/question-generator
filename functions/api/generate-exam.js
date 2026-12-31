/**
 * ═══════════════════════════════════════════════════════════════════
 * Cloudflare Pages Function - EDUFORMIUM Questions Generator
 * FILE: functions/api/generate-exam.js   (v4 - shared wallet, Gemini, streaming, hardened)
 *
 * v4 correction: earlier versions of this app used a SEPARATE exam_credits
 * wallet. Per explicit direction, this app now shares the SAME `coins`
 * wallet as the Lesson Planner - a teacher with 200 coins there sees the
 * same 200 (×30 for display, see note below) here immediately, no
 * separate top-up, no starting from zero. This file now reads/writes the
 * real `coins` table via the real `decrement_coins`/`increment_coins`
 * Postgres RPCs - copied from functions/api/generate-premium.js's own
 * deductCoins()/refundCoins(), including its exact error handling
 * ("insufficient_coins" text match) and its exact read-then-write
 * fallback if the RPC is ever missing - not reinvented.
 *
 * DISPLAY_CREDIT_MULTIPLIER: your real App.jsx multiplies the raw `coins`
 * balance by 30 before showing it to a teacher (a raw balance of 5 shows
 * as "150"). That multiplier is CLIENT-SIDE ONLY - this file always
 * works in raw units, matching generate-premium.js exactly. The client
 * (QuestionsGenerator.jsx) applies ×30 only when rendering the number.
 *
 * v3 correction (still true): earlier versions of this file called the
 * Anthropic API. That was wrong - this codebase's actual AI provider is
 * Google Gemini (gemini-3.6-flash for the paid/premium tier, per
 * generate-premium.js; gemini-2.5-flash + Groq fallback for the free
 * tier, per generate.js). This file calls the same gemini-3.6-flash
 * endpoint, the same request shape, and the same GEMINI_API_KEY env var.
 *
 * Changes from v1, and why:
 *   - SECTION-BY-SECTION generation (via examTemplate.js's buildSectionPrompt)
 *     instead of one giant AI call. A 40-question single-shot paper risks
 *     truncating mid-JSON near the token limit; each section here is small
 *     enough that truncation is effectively eliminated, and a failed
 *     section can be retried without redoing the whole paper.
 *   - STREAMED response (newline-delimited JSON) so the client can show
 *     real per-section progress instead of one 30-45s blocking spinner -
 *     directly addresses the "no lag on low-end Android" requirement,
 *     since perceived responsiveness matters as much as raw speed there.
 *   - RATE LIMITING off `exam_generations` timestamps - no new table needed.
 *   - INPUT SCREENING via the shared moderation module before any credit
 *     is reserved or any AI call is made.
 *   - RETRY: each section gets up to 2 attempts before the whole
 *     generation is aborted and refunded.
 *
 * Same shared-Supabase-project / shared-JWT-secret pattern as before -
 * see README_INTEGRATION.md for the full env var list.
 * ═══════════════════════════════════════════════════════════════════
 */

import { screenExamInput } from "../_shared/moderation.js";
import { buildSectionPrompt } from "../_shared/examPrompt.js";
import { getBeceProfile, beceSections } from "../_shared/beceStyle.js";
import { getWassceProfile, wassceSections, repairExamSection, checkExamSection, renumberExamSections } from "../_shared/wassceStyle.js";
import { callFreeAI } from "../_shared/freeGeneration.js";
import { findFigureGaps, NEEDS_REAL_PICTURE } from "../_shared/figureContract.js";
import { renderDiagramTemplate, describeTemplatesForPrompt, candidateTemplates } from "../_shared/diagramRegistry.js";
import { lintFigureSVG, requiredLabels, isSafeGeneratedSVG } from "../_shared/svgSafety.js";
import { withUsage, addUsage, logUsage } from "../_shared/usage.js";
import { checkAndRepairObjective, buildSolverPrompt, parseSolverReply } from "../_shared/answerCheck.js";
import { validateSelection } from "../_shared/internationalCurricula.js";
import { repairLatexJson } from "../_shared/mathJson.js";
import { FREE_TIER_MAX_SECTIONS, FREE_TIER_MAX_TOTAL_QUESTIONS, FREE_TIER_ALLOWED_TYPES, FREE_TIER_DAILY_LIMIT } from "../_shared/freeTierLimits.js";

const AI_MODEL_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent";
// Priced consistently with the Lesson Planner's real precedent, not an
// arbitrary guess: COINS_PER_LESSON = 0.5 in generate-premium.js, one
// premium lesson = one AI call. This app makes one AI call per SECTION
// (that's the whole point of the section-by-section reliability fix), so
// at the same 0.5-per-call rate, a typical 2-3 section exam costs 1-1.5
// units - matching real Ghana market economics: at COIN_PACKAGES' actual
// GHS/coin rates (see functions/api/exam-payment), that's roughly
// GHS 0.50-1.50 for a WHOLE CLASS's exam, versus GHS 25-55 PER STUDENT
// from an external mock-exam vendor.
const CREDIT_COST_PER_SECTION_WITH_MARKING = 0.5;
const CREDIT_COST_REGENERATE = 0.1;   // replacing ONE question: a single small AI call
const CREDIT_COST_PER_SECTION_QUESTIONS_ONLY = 0.35; // shorter output (no marking-guide prose) - genuinely cheaper to generate, priced accordingly

// Free tier is deliberately a smaller "quiz" product, not a stripped-down
// exam: capped section count/size, objective+structured only (no essay -
// that's the most "premium"-feeling deliverable), and always Questions
// Only (no marking scheme) regardless of what the client requests. This
// keeps free-tier quota burn predictable (each section = 1 AI call against
// a shared free-key pool) and gives free→paid a clear, honest value story.
// Limits imported from freeTierLimits.js - single source of truth shared
// with the client, so the two can't silently drift apart.
// FIX: Gemini 2.5/3.x "thinking" tokens count against maxOutputTokens. At 4000 the
// model could burn the whole budget thinking and return empty/truncated JSON, and
// 30s was too short for a section with marking guide + SVG. Both made every
// attempt fail, so the user saw a frozen bar and then the generic error.
const MAX_TOKENS_PER_SECTION = 16000;
const SECTION_TIMEOUT_MS = 90000;
const FALLBACK_MODEL_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";
const MAX_SECTION_ATTEMPTS = 3;

const RATE_LIMIT_SHORT = { windowSeconds: 120, max: 3 };   // 3 generations / 2 min
const RATE_LIMIT_DAILY = { windowSeconds: 86400, max: 30 }; // 30 generations / day

function resolveEnv(raw, request) {
  const isDev = new URL(request.url).hostname.startsWith("dev.");
  return {
    ...raw,
    SUPABASE_URL:         isDev ? raw.DEV_SUPABASE_URL         : (raw.PROD_SUPABASE_URL         || raw.SUPABASE_URL),
    SUPABASE_SERVICE_KEY: isDev ? raw.DEV_SUPABASE_SERVICE_KEY : (raw.PROD_SUPABASE_SERVICE_KEY || raw.SUPABASE_SERVICE_KEY),
    JWT_SECRET:           isDev ? raw.DEV_JWT_SECRET           : (raw.PROD_JWT_SECRET           || raw.JWT_SECRET),
    ALLOWED_ORIGIN:       isDev ? raw.DEV_ALLOWED_ORIGIN       : (raw.PROD_ALLOWED_ORIGIN       || raw.ALLOWED_ORIGIN),
  };
}
function corsHeaders(env) {
  return { "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization" };
}
function jsonResp(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } }); }

async function verifyJWT(token, secret) {
  try {
    const [header, body, sig] = token.split(".");
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const sigBytes = Uint8Array.from(atob(sig.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, enc.encode(`${header}.${body}`));
    if (!valid) return null;
    const payload = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/")));
    if (payload.exp && payload.exp < Date.now() / 1000) return null;
    if (payload.purpose) return null;   // a password-reset token is not a login session
    return payload;
  } catch { return null; }
}
async function sb(env, path, opts = {}) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) throw new Error("Server misconfigured: Supabase env vars not set for this environment.");
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1${path}`, {
    ...opts,
    headers: { "Content-Type": "application/json", "apikey": env.SUPABASE_SERVICE_KEY, "Authorization": `Bearer ${env.SUPABASE_SERVICE_KEY}`, "Prefer": "return=representation", ...(opts.headers || {}) },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.message || data?.error || `Supabase ${res.status}`);
  return data;
}
async function requireUser(request, env) {
  const token = (request.headers.get("Authorization") || "").replace("Bearer ", "").trim();
  if (!token) return null;
  return verifyJWT(token, env.JWT_SECRET);
}

/* ── SHARED coins wallet - same `coins` table, same RPCs as
      generate-premium.js's deductCoins()/refundCoins()/getBalance(),
      ported verbatim (not reimplemented) so behavior - including the
      exact "insufficient_coins" and RPC-missing-fallback handling -
      matches byte-for-byte. deductCoins THROWS on failure (does not
      return {ok:false}) - the caller below is written to match. ── */
async function getBalance(env, userId) {
  try {
    const rows = await sb(env, `/coins?user_id=eq.${userId}&select=balance`);
    return rows?.[0]?.balance ?? 0;
  } catch {
    return 0;
  }
}

/* ── Atomic coin deduction via Postgres RPC ── */
async function deductCoins(env, userId, amount) {
  try {
    const result = await sb(env, `/rpc/decrement_coins`, {
      method: "POST",
      body: JSON.stringify({ p_user_id: userId, p_amount: amount }),
    });
    const newBalance = typeof result === "number" ? result : (result?.[0] ?? null);
    if (newBalance === null || newBalance === undefined) throw new Error("decrement returned no value");
    return newBalance;
  } catch (rpcErr) {
    const msg = rpcErr.message || "";

    if (msg.includes("insufficient_coins")) {
      throw new Error(`Insufficient credits.`, { cause: rpcErr });
    }

    const rpcMissing = (
      msg.includes("could not find") ||
      msg.includes("does not exist") ||
      msg.includes("404") ||
      msg.includes("PGRST202") ||
      msg.includes("decrement returned no value")
    );

    if (!rpcMissing) {
      console.error(`[generate-exam] Coin deduction failed for user ${userId}:`, msg);
      throw new Error("We couldn't process your credit balance right now. Please try again in a moment.", { cause: rpcErr });
    }

    // Fallback: read-then-write
    const balance = await getBalance(env, userId);
    if (balance < amount) {
      // Don't quote a raw balance here - the UI multiplies real balances by
      // DISPLAY_CREDIT_MULTIPLIER (30x) before showing them to the user, and
      // that constant only exists client-side, so a raw number here would
      // show the wrong (much smaller) figure than what the user sees on screen.
      throw new Error(`Insufficient credits. Please buy more credits to continue.`, { cause: rpcErr });
    }
    await sb(env, `/coins?user_id=eq.${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ balance: balance - amount, updated_at: new Date().toISOString() }),
    });
    return balance - amount;
  }
}

/* ── Atomic coin refund ── */
async function refundCoins(env, userId, amount) {
  try {
    await sb(env, `/rpc/increment_coins`, {
      method: "POST",
      body: JSON.stringify({ p_user_id: userId, p_amount: amount }),
    });
  } catch {
    try {
      const current = await getBalance(env, userId);
      await sb(env, `/coins?user_id=eq.${userId}`, {
        method: "PATCH",
        body: JSON.stringify({ balance: current + amount, updated_at: new Date().toISOString() }),
      });
    } catch (fallbackErr) {
      console.error("[generate-exam] refund fallback failed:", fallbackErr.message);
    }
  }
}

/* ── Rate limiting, off exam_generations timestamps - no new table ── */
async function checkRateLimit(env, userId) {
  const now = Date.now();
  const shortSince = new Date(now - RATE_LIMIT_SHORT.windowSeconds * 1000).toISOString();
  const dailySince = new Date(now - RATE_LIMIT_DAILY.windowSeconds * 1000).toISOString();

  const [shortRows, dailyRows] = await Promise.all([
    sb(env, `/exam_generations?user_id=eq.${userId}&curriculum=eq.GES&created_at=gte.${shortSince}&select=id`),
    sb(env, `/exam_generations?user_id=eq.${userId}&curriculum=eq.GES&created_at=gte.${dailySince}&select=id`),
  ]);

  if ((shortRows || []).length >= RATE_LIMIT_SHORT.max) {
    return { ok: false, message: "You're generating exams too quickly. Please wait a couple of minutes and try again." };
  }
  if ((dailyRows || []).length >= RATE_LIMIT_DAILY.max) {
    return { ok: false, message: "You've reached today's exam-generation limit. Please try again tomorrow, or contact support if you need a higher limit." };
  }
  return { ok: true };
}

/**
 * Replacing a single question has its OWN limits, counted from rows logged with curriculum "REPLACE", so it neither
 * blocks nor is blocked by full-exam generation. Every attempt is logged BEFORE the AI call, so failed attempts count too
 * (otherwise a failing request could be repeated for free). Generous for a teacher fixing a paper, tight for a script.
 */
const REPLACE_LIMIT_SHORT = { windowSeconds: 600, max: 12 };          // 12 replacements / 10 min
const REPLACE_LIMIT_DAILY = { premium: 200, free: 40 };                 // per day
async function checkReplaceLimit(env, userId, tier) {
  const now = Date.now();
  const [shortRows, dailyRows] = await Promise.all([
    sb(env, `/exam_generations?user_id=eq.${userId}&curriculum=eq.REPLACE&created_at=gte.${new Date(now - REPLACE_LIMIT_SHORT.windowSeconds * 1000).toISOString()}&select=id`),
    sb(env, `/exam_generations?user_id=eq.${userId}&curriculum=eq.REPLACE&created_at=gte.${new Date(now - 86400000).toISOString()}&select=id`),
  ]);
  if ((shortRows || []).length >= REPLACE_LIMIT_SHORT.max) return { ok: false, message: "You're replacing questions very quickly. Please wait a few minutes and try again." };
  if ((dailyRows || []).length >= REPLACE_LIMIT_DAILY[tier === "free" ? "free" : "premium"]) return { ok: false, message: "You've reached today's limit for replacing questions. Please try again tomorrow." };
  return { ok: true };
}
async function logReplacement(env, userId, meta, creditCost, tier) {
  await sb(env, "/exam_generations", {
    method: "POST",
    body: JSON.stringify({ user_id: userId, subject: String(meta.subject || "").slice(0, 200), class: String(meta.className || "").slice(0, 100), exam_type: "replace-question", curriculum: "REPLACE", credits_used: creditCost, question_count: 1, tier }),
  }).catch(() => {});
}

/** Free tier's own, stricter daily cap - separate from the general rate limit above. */
async function checkFreeTierLimit(env, userId) {
  const todaySince = new Date(Date.now() - 86400 * 1000).toISOString();
  const rows = await sb(env, `/exam_generations?user_id=eq.${userId}&curriculum=eq.GES&tier=eq.free&created_at=gte.${todaySince}&select=id`);
  if ((rows || []).length >= FREE_TIER_DAILY_LIMIT) {
    return { ok: false, message: `You've used your ${FREE_TIER_DAILY_LIMIT} free quizzes for today. Try again tomorrow, or use Premium for unlimited generations.` };
  }
  return { ok: true };
}

async function logExamGeneration(env, userId, meta, creditCost, tier) {
  await sb(env, "/exam_generations", {
    method: "POST",
    body: JSON.stringify({
      user_id: userId,
      subject: String(meta.subject || "").slice(0, 200),
      class: String(meta.className || "").slice(0, 100),
      exam_type: String(meta.examType || "").slice(0, 100),
      curriculum: "GES",
      credits_used: creditCost,
      question_count: meta.questionCount || null,
      total_marks: meta.totalMarks || null,
      tier,
    }),
  }).catch(() => {});

  // Also log into the SAME shared `/generations` table the Lesson Planner
  // writes to (generate-premium.js's logGen / generate.js's equivalent) -
  // this is what makes exam activity show up in the existing admin panel's
  // stats/activity views with zero admin-code changes. Uses "exam-premium"/
  // "exam-free" as the tier value, NOT "premium"/"free" - the Lesson
  // Planner's own free-tier daily-limit check filters this table on
  // tier=eq.free (see functions/api/generate.js), and reusing that exact
  // value would silently inflate a teacher's LESSON PLANNER free-tier count
  // with unrelated exam activity. Distinct values keep this additive.
  await sb(env, "/generations", {
    method: "POST",
    body: JSON.stringify({
      user_id: userId,
      subject: String(meta.subject || "").slice(0, 200),
      class: String(meta.className || "").slice(0, 100),
      tier: tier === "free" ? "exam-free" : "exam-premium",
      coins_used: creditCost,
    }),
  }).catch(() => {});
}

/* ── Extract text from Gemini response - Gemini 2.5+/3.x Flash may return
      thinking tokens as separate parts with thought:true; collect only the
      non-thought parts. Identical logic to generate-premium.js's helper. ── */
function extractGeminiText(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  if (parts.length === 0) return "";
  const text = parts.filter(p => !p.thought).map(p => p.text || "").join("").trim();
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

function extractJSON(raw) {
  let cleaned = raw.replace(/```json[\s\S]*?```/g, m => m.slice(7, -3)).replace(/```[\s\S]*?```/g, m => m.slice(3, -3)).trim();
  const objMatch = cleaned.match(/\{[\s\S]*\}/);
  if (objMatch) cleaned = objMatch[0];
  return JSON.parse(repairLatexJson(cleaned));   // LaTeX backslashes (\frac, \times...) are not valid JSON escapes - see mathJson.js
}
async function callGeminiOnce(url, env, systemPrompt, userPrompt, maxTokens, timeoutMs, expectJSON, withThinkingCap) {
  const res = await fetch(`${url}?key=${env.GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: maxTokens,
        topP: 0.9,
        ...(expectJSON ? { responseMimeType: "application/json" } : {}),
        // Keep thinking small so it can't eat the output budget.
        ...(withThinkingCap ? { thinkingConfig: { thinkingBudget: 1024 } } : {}),
      },
    }),
  });
  const raw = await res.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch {}
  addUsage(env, data);   // every reply counts, even a cut-off one: it was billed
  if (!res.ok) {
    const e = new Error(`AI provider HTTP ${res.status}: ${data?.error?.message || raw.slice(0, 300)}`);
    e.status = res.status;
    throw e;
  }
  const finish = data?.candidates?.[0]?.finishReason;
  const text = extractGeminiText(data);
  if (!text) throw new Error(`AI provider returned empty text (finishReason=${finish || data?.promptFeedback?.blockReason || "unknown"})`);
  if (finish === "MAX_TOKENS") throw new Error("AI output was cut off (MAX_TOKENS), JSON incomplete");
  return text;
}

async function callAI(env, systemPrompt, userPrompt, maxTokens, timeoutMs, expectJSON = true) {
  if (!env.GEMINI_API_KEY) throw new Error("Server misconfigured: GEMINI_API_KEY not set for this environment.");
  // Try: primary model → primary without thinking cap (if it rejected the field) → fallback model.
  const plans = [
    [AI_MODEL_URL, true],
    [AI_MODEL_URL, false],
    [FALLBACK_MODEL_URL, true],
  ];
  let lastErr;
  for (const [url, cap] of plans) {
    try {
      return await callGeminiOnce(url, env, systemPrompt, userPrompt, maxTokens, timeoutMs, expectJSON, cap);
    } catch (e) {
      lastErr = e;
      console.error(`[generate-exam] AI call failed (${url.split("/models/")[1]}, cap=${cap}):`, e.message);
      // 400 = bad request shape (e.g. thinkingConfig unsupported) → next plan. 401/403 = key problem → stop.
      if (e.status === 401 || e.status === 403) break;
    }
  }
  throw lastErr;
}

/** Safety net: the model sometimes still emits em dashes despite the prompt rule. Swap them for plain punctuation. */
function stripEmDashes(obj) {
  const D = "\u2014";
  return JSON.parse(JSON.stringify(obj).split(" " + D + " ").join(", ").split(D).join("-"));
}

/** Runs the independent answer-key check for one objective section. Never throws into the caller's flow (it is caught there). */
async function verifySectionKeys(env, cfg, section, questions) {
  const clip = (t) => String(t ?? "").replace(/\s+/g, " ").slice(0, 160);
  return checkAndRepairObjective({
    questions,
    solve: async (list) => {
      const { system, user } = buildSolverPrompt(list);
      return parseSolverReply(await callAI(env, system, user, 4000, 60000));
    },
    regenerate: async () => {
      const r = await generateSection(env, {
        ...cfg,
        avoidQuestions: questions.map(q => clip(q.text)).slice(0, 30),
        revisionNote: "Write one fresh, unambiguous question with exactly ONE clearly correct option and three plausible wrong ones.",
      }, { ...section, questionCount: 1 }, false, callAI);
      return r.section.questions[0];
    },
  });
}

/** Generates ONE section, retrying up to MAX_SECTION_ATTEMPTS on parse/shape failure. */
async function generateSection(env, cfg, section, isFirstSection, aiStrategy) {
  const expectedSectionMarks = Number(section.questionCount) * Number(section.marksPerQuestion);
  let lastErr, feedback = "";
  for (let attempt = 1; attempt <= MAX_SECTION_ATTEMPTS; attempt++) {
    try {
      const prompt = buildSectionPrompt(cfg, section, isFirstSection, feedback);
      const raw = await aiStrategy(env, prompt, "Generate this section now, following every rule exactly. Return only the JSON object.", MAX_TOKENS_PER_SECTION, SECTION_TIMEOUT_MS);
      const parsed = stripEmDashes(extractJSON(raw));
      if (cfg.examStyle === "wassce") repairExamSection(section, parsed);                    // renumber, strip option letters, balance markup
      else if (cfg.examStyle === "bece") repairExamSection(section, parsed, { markup: false });   // BECE: renumber and strip option letters only
      const questions = parsed.section?.questions;
      // The section's id is OURS to set, not the model's: the client matches finished sections to the requested structure by id,
      // and a missing or mistyped id would reject a paper the teacher has already been charged for.
      // The same goes for the section's type and label: the paper audit, the print layout and the answer key all branch on `type`, so a model
      // that forgets to echo it must not turn a sound objective section into dozens of false "not an objective question" warnings.
      if (parsed.section && typeof parsed.section === "object") {
        parsed.section.id = section.id;
        parsed.section.type = section.type;
        if (!String(parsed.section.label || "").trim() && section.label) parsed.section.label = section.label;
      }
      if (!parsed.section || !Array.isArray(questions) || questions.length !== Number(section.questionCount)) {
        throw new Error(`Section ${section.id} returned ${questions?.length ?? 0} question(s), expected ${section.questionCount}.`);
      }
      // Marks-integrity check - same rule the client re-verifies with
      // validateExamData(), but checked HERE, before the section is
      // accepted, so a bad total triggers a retry instead of surfacing an
      // error to the teacher after credits have already been committed.
      const actualSectionMarks = questions.reduce((sum, q) => sum + (Number(q.marks) || 0), 0);
      if (actualSectionMarks !== expectedSectionMarks) {
        throw new Error(`Section ${section.id} marks don't add up: expected ${expectedSectionMarks}, got ${actualSectionMarks}.`);
      }
      const badParts = questions.find(q => Array.isArray(q.parts) && q.parts.length &&
        q.parts.reduce((sum, p) => sum + (Number(p.marks) || 0), 0) !== Number(q.marks));
      if (badParts) {
        throw new Error(`Section ${section.id}, Question ${badParts.number}: part marks don't sum to the question total.`);
      }
      if (cfg.examStyle === "wassce" || cfg.examStyle === "bece") {
        const wErr = checkExamSection(section, questions, { objectiveOnly: cfg.examStyle === "bece" });
        if (wErr) throw new Error(wErr);
      }
      // FIGURE CONTRACT: a question must never point at a figure that does not exist. Until the last attempt the section is
      // sent back with the exact question numbers; on the last attempt it is accepted and the browser draws what is missing
      // (see partFigures.js), so a teacher who has already paid never loses a paper over a picture.
      if (cfg.allowDiagrams !== false && attempt < MAX_SECTION_ATTEMPTS) {
        const gaps = findFigureGaps(questions, { objective: section.type === "objective" });
        if (gaps.length) throw new Error(`Question${gaps.length > 1 ? "s" : ""} ${gaps.map(g => g.number).join(", ")} refer${gaps.length > 1 ? "" : "s"} to a figure ("the diagram below", "Figure 1", ...) but no [FIGURE: ...] line is written for ${gaps.length > 1 ? "them" : "it"}. Add a complete [FIGURE: ...] line to ${gaps.length > 1 ? "each" : "it"}, or rewrite the question so it needs no figure.`);
      }
      return parsed;
    } catch (e) {
      lastErr = e;
      // Tell the model what was WRONG with its answer, never what went wrong on our side (provider outages, timeouts, config).
      feedback = e instanceof SyntaxError ? "Your reply was not valid JSON. Return ONLY the JSON object, with every string properly quoted."
        : /^(Section |Questions? \d)/.test(String(e?.message)) ? e.message : "";
      console.error(`[generate-exam] section ${section.id} attempt ${attempt}/${MAX_SECTION_ATTEMPTS} failed:`, e.message);
      if (attempt < MAX_SECTION_ATTEMPTS) continue;
    }
  }
  throw lastErr || new Error(`Section ${section.id} failed to generate.`);
}

export async function onRequest(context) {
  const { request } = context;
  const env = resolveEnv(context.env, request);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(env) });
  if (request.method !== "POST") return withCORS(jsonResp({ error: "Method not allowed." }, 405), env);

  let body;
  try { body = await request.json(); } catch { return withCORS(jsonResp({ error: "Invalid request." }, 400), env); }
  const mode = body.mode || "generate-exam";

  const user = await requireUser(request, env);
  if (!user) return withCORS(jsonResp({ error: "Please sign in to generate exams." }, 401), env);

  if (mode === "suggest-topics") return withCORS(await handleSuggestTopics(body, env), env);
  if (mode === "draw-figure") return withCORS(await handleDrawFigure(body, env), env);
  if (mode === "regenerate-question") return withCORS(await handleRegenerateQuestion(body, env, user), env);
  if (mode !== "generate-exam") return withCORS(jsonResp({ error: "Unknown mode." }, 400), env);

  return withCORS(await handleGenerateExamStreaming(body, env, user), env);
}
function withCORS(response, env) {
  const r = new Response(response.body, response);
  Object.entries(corsHeaders(env)).forEach(([k, v]) => r.headers.set(k, v));
  return r;
}

async function handleSuggestTopics(body, env) {
  const { subject, className, strand } = body;
  const programme = String(body.programme || "").replace(/[^A-Za-z &/-]/g, "").trim().slice(0, 40);
  if (!subject || !className) return jsonResp({ error: "Subject and class are required." }, 400);
  // An international curriculum is described from the registry (never from free text) so a typed field cannot steer the prompt.
  const sel = validateSelection(body.curriculum);
  try {
    const prompt = sel.ok
      ? `List 8-12 exam-worthy topic names for ${sel.curriculumLabel}, ${sel.levelLabel}, ${sel.year}, subject "${String(subject).slice(0, 80)}". Pitch them for that year group only (not earlier or later years), use the topic names a teacher of that curriculum would recognise, and cover the main areas of the year. Reply with a JSON array of short strings (each under 60 characters), nothing else.`
      : `List 6-10 exam-worthy topic names for GES ${subject}, class "${className}"${programme && programme !== "Core Subjects" ? ` (${programme} programme)` : ""}${strand ? `, within the strand "${strand}"` : ""}. Return ONLY a JSON array of short topic-name strings, nothing else.`;
    const raw = await callAI(env, "You output only valid JSON arrays of strings, nothing else.", prompt, sel.ok ? 700 : 500, 15000);
    const topics = JSON.parse(raw.match(/\[[\s\S]*\]/)?.[0] || "[]").filter(t => typeof t === "string").map(t => t.trim().slice(0, 80)).filter(Boolean).slice(0, 14);
    return jsonResp({ topics });
  } catch {
    return jsonResp({ topics: [] });
  }
}

/**
 * mode "draw-figure": one small AI call that draws ONE exam figure as plain line-art SVG.
 * Like suggest-topics it needs a signed-in user but costs no coins (one short call per figure).
 * The browser re-checks the SVG against its own allowlist before it is ever shown or printed,
 * so nothing returned here is trusted; this only does cheap shape checks.
 */
const FIGURE_ROUTER_PROMPT = (list) => `You decide how to draw ONE figure for a school exam paper in Ghana. Reply with ONLY a JSON object.
- If one of the TEMPLATES below can draw this figure, reply {"template": "<id>", "params": {...}} with that template's params shaped exactly like its example. Templates are always accurate and professional, so use one whenever it fits.
- If none fits, reply {"template": null}.
Rules: every name, number, unit and label comes from the description and the question. Mark each part the pupils must identify with a single capital letter and NEVER write its name. The figure must agree with the correct answer without printing it. Never print a value that the pupils are asked to find.
TEMPLATES
${list}`;

/** Freehand fallback: only used when no template fits. The result is linted and sent back to be fixed before anyone sees it. */
const FIGURE_SYSTEM_PROMPT = `You draw ONE black-and-white line diagram for a school exam paper in Ghana, as a single SVG, in the style of a printed BECE or WASSCE paper. You output ONLY a JSON object {"svg": "<svg ...>...</svg>"} and nothing else.
SVG rules (anything else is rejected):
- Start with <svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 260' ...> and end with </svg>. Use SINGLE quotes for every attribute value.
- Allowed tags: svg, g, defs, marker, line, rect, circle, ellipse, polyline, polygon, path, text, tspan. Nothing else (no style, class, script, image, use, foreignObject, filter, gradient, link or comment).
- Allowed attributes: x, y, x1, y1, x2, y2, cx, cy, r, rx, ry, d, points, fill, stroke, stroke-width, stroke-dasharray, stroke-linecap, stroke-linejoin, transform, font-family, font-size, font-weight, font-style, text-anchor, dominant-baseline, viewBox, width, height, id, marker-end, marker-start, markerWidth, markerHeight, refX, refY, orient.
- Arrowheads: define ONE marker in <defs> and use it, e.g. <defs><marker id='a' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='7' markerHeight='7' orient='auto'><path d='M0,0 L10,5 L0,10 z' fill='#111'/></marker></defs> then <line ... marker-end='url(#a)'/>.
- Black line art on white: stroke='#111', stroke-width 1.5 to 2.5, fill='none', '#fff' or a light grey ('#ddd') for liquids and solids. No colour.
- Text: font-family='Arial, sans-serif', font-size 13 to 15, fill='#111'.
Drawing quality (this is what is checked):
- Draw the real objects with correct proportions (a flask looks like a flask, a beaker like a beaker), large and centred, with a margin of at least 12 on every side. Nothing may leave the viewBox.
- Place labels in clear space beside the drawing, never on top of a line or on top of each other, at least 18 apart. Join each label to its part with a thin straight leader line (stroke-width 1) that ends ON the part.
- Mark every part the pupils must identify with a single CAPITAL LETTER (A, B, C, ...). NEVER write the name of a part that a pupil is meant to identify. If the description already gives letters, use exactly those letters, once each.
- Plain captions that give information (units, axis names, given values, a scale) are allowed. Keep the whole SVG under 6000 characters.`;

const FIGURE_BUDGET_MS = 100000;

async function handleDrawFigure(body, env) {
  env = withUsage(env);
  const res = await drawFigureInner(body, env);
  logUsage("figure", env, { outcome: res.status === 200 ? "drawn" : "refused", status: res.status });
  return res;
}

async function drawFigureInner(body, env) {
  const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
  const description = clean(body.description, 500);
  if (description.length < 4) return jsonResp({ error: "Describe the figure first." }, 400);
  const context = clean(body.context, 1400);
  const screen = screenExamInput({ schoolName: "", pastedSyllabus: `${description} ${context}`, topics: [] });
  if (!screen.ok) return jsonResp({ error: screen.error }, 400);
  // A map or a photograph drawn by a model is worse than an honest empty box: say so and let the teacher add the real picture.
  if (NEEDS_REAL_PICTURE.test(`${description} ${context.slice(0, 300)}`)) {
    return jsonResp({ error: "Maps and photographs can't be drawn accurately by AI. Add your own picture for this figure.", reason: "needs_picture" }, 422);
  }
  const subject = clean(body.subject, 60), className = clean(body.className, 40);
  const brief = `Subject: ${subject || "(not specified)"}${className ? `, ${className}` : ""}\nFigure to draw: ${description}${context ? `\n${context}` : ""}`;
  const t0 = Date.now(), left = () => FIGURE_BUDGET_MS - (Date.now() - t0);

  // 1) A template draws it exactly, so it is always correct: the model only chooses the template and supplies numbers and labels.
  const cands = candidateTemplates(`${description} ${context.slice(0, 400)}`);
  let note = cands.length ? `\nTemplates that probably fit: ${cands.join(", ")}.` : "", pushedBack = false;
  for (let i = 0; i < 3 && left() > 20000; i++) {
    try {
      const raw = await callAI(env, FIGURE_ROUTER_PROMPT(describeTemplatesForPrompt()), brief + note, 2000, 30000);
      const j = extractJSON(raw);
      if (!j || !j.template) {
        // "none fits" for something that plainly has a template: push back once before settling for a freehand drawing
        if (cands.length && !pushedBack) { pushedBack = true; note = `\nA template very probably fits this figure (${cands.join(", ")}). Use it unless the figure truly cannot be drawn with it.`; continue; }
        break;
      }
      const r = renderDiagramTemplate(String(j.template), j.params);
      if (r && isSafeGeneratedSVG(r.svg)) return jsonResp({ svg: r.svg, template: String(j.template), params: r.params, source: "template" });
      note = `\n\nYour last reply could not be drawn: template "${String(j.template).slice(0, 30)}" rejected its params. Shape the params exactly like the example, or reply {"template": null}.`;
    } catch (e) {
      console.error("[generate-exam] draw-figure template step failed:", e?.message);
      break;
    }
  }

  // 2) No template fits: a freehand drawing, kept only if it passes the quality gate (cut-off or overlapping labels, missing letters...)
  const labels = requiredLabels(description);
  let best = null, feedback = "";
  for (let i = 0; i < 2 && left() > 25000; i++) {
    try {
      const raw = await callAI(env, FIGURE_SYSTEM_PROMPT, brief + feedback, 6000, 45000);
      const svg = String(extractJSON(raw)?.svg || "").trim();
      const lint = lintFigureSVG(svg, { labels });
      if (lint.ok) return jsonResp({ svg, source: "ai" });
      if (isSafeGeneratedSVG(svg) && (!best || lint.problems.length < best.n)) best = { svg, n: lint.problems.length };
      feedback = `\n\nYour last drawing was rejected for these faults. Redraw the whole figure and fix every one of them: ${lint.problems.join(" ")}`;
    } catch (e) {
      console.error("[generate-exam] draw-figure freehand step failed:", e?.message);
    }
  }
  // Safe but not perfect: still better than an empty box, and flagged so the teacher is told to check it.
  if (best) return jsonResp({ svg: best.svg, source: "ai", unverified: true });
  return jsonResp({ error: "Couldn't draw this figure. You can try again or add your own picture." }, 502);
}

/**
 * mode "regenerate-question": replaces ONE question on a finished paper (a teacher dislikes it, or the
 * audit flagged it). One small AI call using the normal section prompt for a one-question section, plus
 * the paper's other questions so the new one does not repeat them. Costs CREDIT_COST_REGENERATE coins
 * (refunded if it fails); the free tier can replace the question types it can generate, at no cost.
 * Standard ("school") papers only: BECE and WASSCE sections carry exam-board rules that are rebuilt per section.
 */
async function handleRegenerateQuestion(body, env, user) {
  const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
  const subject = clean(body.subject, 60), className = clean(body.className, 40);
  if (!subject || !className) return jsonResp({ error: "Subject and class are required." }, 400);
  if (body.examStyle === "bece" || body.examStyle === "wassce") return jsonResp({ error: "Replacing a single question works for standard papers. For BECE and WASSCE style, regenerate the section instead." }, 400);
  const sec = body.section && typeof body.section === "object" ? body.section : {};
  const type = ["objective", "structured", "essay"].includes(sec.type) ? sec.type : "";
  const number = Math.floor(Number(body.number));
  const marks = Math.floor(Number(body.marks));
  if (!type || !(number >= 1 && number <= 200) || !(marks >= 1 && marks <= 60)) return jsonResp({ error: "That question can't be replaced." }, 400);
  const tier = body.tier === "free" ? "free" : "premium";
  if (tier === "free" && !FREE_TIER_ALLOWED_TYPES.includes(type)) return jsonResp({ error: "Free mode doesn't support essay questions. Use Premium to replace this one." }, 400);
  const includeMarkingScheme = tier === "free" ? false : (body.includeMarkingScheme !== false);

  const topics = (Array.isArray(body.topics) ? body.topics : []).slice(0, 40).map(t => clean(t, 120)).filter(Boolean);
  const avoidQuestions = (Array.isArray(body.avoidQuestions) ? body.avoidQuestions : []).slice(0, 30).map(t => clean(t, 180)).filter(Boolean);
  const revisionNote = clean(body.revisionNote, 200);
  const pastedSyllabus = String(body.pastedSyllabus ?? "").slice(0, 6000);
  const screen = screenExamInput({ schoolName: "", pastedSyllabus: [revisionNote, pastedSyllabus].filter(Boolean).join("\n"), topics });
  if (!screen.ok) return jsonResp({ error: screen.error }, 400);

  const rl = await checkReplaceLimit(env, user.sub, tier);
  if (!rl.ok) return jsonResp({ error: rl.message }, 429);

  const creditCost = tier === "free" ? 0 : CREDIT_COST_REGENERATE;
  let balance = null;
  if (creditCost > 0) {
    try { balance = await deductCoins(env, user.sub, creditCost); }
    catch (e) { return jsonResp({ error: e.message || "Not enough credits. Please top up to continue." }, 402); }
  }

  await logReplacement(env, user.sub, { subject, className }, creditCost, tier);   // logged before the AI call so failed attempts count too
  const section = { id: clean(sec.id, 8) || "A", label: clean(sec.label, 60) || "Section", type, questionCount: 1, marksPerQuestion: marks };
  const cfg = {
    schoolName: "", className, curriculum: body.curriculum, programme: clean(body.programme, 40), subject, term: clean(body.term, 30),
    examType: clean(body.examType, 40) || "Class Test", durationMinutes: Number(body.durationMinutes) || 60,
    topics, pastedSyllabus, difficulty: clean(body.difficulty, 20) || "Moderate", languageStyle: clean(body.languageStyle, 20) || "Balanced",
    cognitiveLevels: (Array.isArray(body.cognitiveLevels) ? body.cognitiveLevels : ["Recall", "Application"]).slice(0, 3).map(l => clean(l, 30)),
    allowDiagrams: false, includeMarkingScheme, examStyle: "school", avoidQuestions, revisionNote,
  };
  try {
    const result = await generateSection(env, cfg, section, false, tier === "free" ? callFreeAI : callAI);
    const question = { ...result.section.questions[0], number };
    return jsonResp({ question, creditsRemaining: balance });
  } catch (e) {
    console.error("[generate-exam] regenerate-question failed:", e?.message);
    let creditsRemaining = null;
    if (creditCost > 0) { await refundCoins(env, user.sub, creditCost); creditsRemaining = await getBalance(env, user.sub); }
    return jsonResp({ error: "Couldn't write a replacement question. Please try again. You have not been charged.", creditsRemaining }, 502);
  }
}

async function handleGenerateExamStreaming(body, env, user) {
  env = withUsage(env);   // real token counts for this request (see _shared/usage.js)
  const { subject, className, sections, schoolName = "", pastedSyllabus = "", topics = [] } = body;
  const tier = body.tier === "free" ? "free" : "premium";
  // Free tier always generates Questions Only - see FREE_TIER_* constants' comment for why.
  const includeMarkingScheme = tier === "free" ? false : (body.includeMarkingScheme !== false);

  // ── Validation ──
  if (!subject || !className) return jsonResp({ error: "Subject and class are required." }, 400);
  if (!Array.isArray(sections) || !sections.length) return jsonResp({ error: "At least one exam section is required." }, 400);
  // The browser's builder allows 8 sections; leave headroom for exam-board papers, but never an unbounded list.
  if (sections.length > 12) return jsonResp({ error: "That paper has too many sections." }, 400);
  // Every section must carry a usable shape BEFORE any credit is reserved or any AI call is made. Previously only an upper bound
  // was checked, so a count of 0, a negative, a fraction or a non-number got through and cost three AI calls per section before failing.
  const malformed = sections.some(s => !s || typeof s !== "object" || !Number.isInteger(Number(s.questionCount)) || Number(s.questionCount) < 1 ||
    !Number.isFinite(Number(s.marksPerQuestion)) || Number(s.marksPerQuestion) <= 0 || Number(s.marksPerQuestion) > 60);
  if (malformed) return jsonResp({ error: "One of the sections has an invalid number of questions or marks." }, 400);
  const excessive = sections.find(s => Number(s.questionCount) > 60);
  if (excessive) return jsonResp({ error: `Section ${excessive.id} requests too many questions.` }, 400);

  // WASSCE style is a full multi-section paper, so say so plainly before the generic free-quiz limits below.
  if (tier === "free" && body.examStyle === "wassce") return jsonResp({ error: "WASSCE style papers need Premium AI." }, 400);

  // ── Free-tier caps: a smaller quiz product, not a stripped exam ──
  if (tier === "free") {
    if (sections.length > FREE_TIER_MAX_SECTIONS) {
      return jsonResp({ error: `Free quizzes are limited to ${FREE_TIER_MAX_SECTIONS} sections. Use Premium for full exams.` }, 400);
    }
    const disallowedType = sections.find(s => !FREE_TIER_ALLOWED_TYPES.includes(s.type));
    if (disallowedType) {
      return jsonResp({ error: `Free quizzes don't support ${disallowedType.type} (essay) sections yet. Use Premium for full exams.` }, 400);
    }
    const totalQuestions = sections.reduce((sum, s) => sum + (Number(s.questionCount) || 0), 0);
    if (totalQuestions > FREE_TIER_MAX_TOTAL_QUESTIONS) {
      return jsonResp({ error: `Free quizzes are limited to ${FREE_TIER_MAX_TOTAL_QUESTIONS} questions total. Use Premium for full exams.` }, 400);
    }
  }

  // ── BECE style: the section rules (hints, rubrics, numbering, answer-any) are rebuilt HERE from the
  // server's own profile for the subject. Only the question counts and marks come from the browser,
  // so no browser-supplied text can reach the prompt through these fields. ──
  const isBece = body.examStyle === "bece";
  const isWassce = body.examStyle === "wassce";
  if (isBece && tier === "free") return jsonResp({ error: "BECE style papers need Premium AI." }, 400);
  if (isWassce && tier === "free") return jsonResp({ error: "WASSCE style papers need Premium AI." }, 400);
  let runSections = sections;
  let beceProfile = null;
  if (isBece || isWassce) {
    beceProfile = isWassce ? getWassceProfile(subject) : getBeceProfile(subject);
    const canon = Object.fromEntries((isWassce ? wassceSections(beceProfile) : beceSections(beceProfile)).map(c => [c.id, c]));
    runSections = sections.map(sc => {
      const c = canon[sc.id];
      const questionCount = Math.max(1, Math.min(60, Number(sc.questionCount) || 1));
      const marksPerQuestion = Math.max(1, Math.min(60, Number(sc.marksPerQuestion) || 1));
      if (!c) return { id: String(sc.id).slice(0, 8), label: String(sc.label || "").slice(0, 60), type: sc.type === "objective" ? "objective" : sc.type === "essay" ? "essay" : "structured", questionCount, marksPerQuestion, paper: 2 };
      return { ...c, questionCount, marksPerQuestion, ...(c.answerAny ? { answerAny: Math.max(1, Math.min(Number(sc.answerAny) || c.answerAny, questionCount)) } : {}) };
    });
    runSections = renumberExamSections(runSections);   // a changed question count shifts the numbering of later sections
  }

  // ── Continuing an interrupted run ──
  // The browser may already hold some finished sections (it kept them as they arrived) and sends their ids. Only the rest are
  // written, and only the rest are charged. Numbering was settled above on the FULL list, so the continuation lines up exactly.
  let skipIds = [];
  if (Array.isArray(body.skipSectionIds) && body.skipSectionIds.length) {
    const known = new Set(runSections.map(sc => String(sc.id)));
    skipIds = [...new Set(body.skipSectionIds.slice(0, 50).map(String))].filter(id => known.has(id));
    if (skipIds.length >= runSections.length) return jsonResp({ error: "Every section is already written, so there is nothing left to generate." }, 400);
  }
  const sectionsToRun = skipIds.length ? runSections.filter(sc => !skipIds.includes(String(sc.id))) : runSections;
  const startsWithFirst = !skipIds.includes(String(runSections[0].id)); // the title and instructions come with the paper's first section

  // ── Input screening (before any credit reservation or AI call) ──
  const screen = screenExamInput({ schoolName, pastedSyllabus, topics });
  if (!screen.ok) return jsonResp({ error: screen.error }, 400);

  // ── Rate limit (general, both tiers) + free tier's own stricter daily cap ──
  const rl = await checkRateLimit(env, user.sub);
  if (!rl.ok) return jsonResp({ error: rl.message }, 429);
  if (tier === "free") {
    const freeLimit = await checkFreeTierLimit(env, user.sub);
    if (!freeLimit.ok) return jsonResp({ error: freeLimit.message }, 429);
  }

  // ── Deduct coins - free tier costs 0, nothing to deduct/refund ──
  // Scales with section count = actual AI call count, matching how coins
  // scale with actual generations in the Lesson Planner (see cost comment
  // above). Rounded to 2 decimals - the shared coins wallet already
  // supports fractional amounts, same as the Lesson Planner's 0.5-coin
  // lessons (COINS_PER_LESSON in generate-premium.js).
  const perSectionRate = includeMarkingScheme ? CREDIT_COST_PER_SECTION_WITH_MARKING : CREDIT_COST_PER_SECTION_QUESTIONS_ONLY;
  const creditCost = tier === "free" ? 0 : Math.round(sectionsToRun.length * perSectionRate * 100) / 100;
  let balanceAfterDeduction = null;
  if (tier !== "free") {
    try {
      balanceAfterDeduction = await deductCoins(env, user.sub, creditCost);
    } catch (e) {
      return jsonResp({ error: e.message || "Not enough credits. Please top up to continue." }, 402);
    }
  }

  const aiStrategy = tier === "free" ? callFreeAI : callAI;
  const bodyWithTierDefaults = { ...body, includeMarkingScheme, curriculum: (isWassce || isBece) ? undefined : body.curriculum, ...(isWassce ? { examStyle: "wassce" } : isBece ? { examStyle: "bece", beceScheme: beceProfile.scheme, beceLanguage: beceProfile.language || "" } : { examStyle: "school" }) };

  const encoder = new TextEncoder();
  // Credits were reserved above. They are given back if the run does not reach the teacher: a failure we catch, OR the browser
  // disconnecting (page refreshed, tab killed, signal lost). `settled` makes sure that happens exactly once, and never after success.
  let settled = false;
  let clientGone = false;
  const refundOnce = async () => {
    if (settled) return;
    settled = true;
    if (tier !== "free" && creditCost > 0) await refundCoins(env, user.sub, creditCost);
  };

  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj) => controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      const examData = { title: "", instructions: [], sections: [], answerKey: [] };
      const answerCheck = { checked: 0, disagreed: 0, replaced: 0, disputed: 0 };
      try {
        for (let i = 0; i < sectionsToRun.length; i++) {
          if (clientGone) throw new Error("client disconnected"); // stop spending AI calls on a paper nobody is waiting for
          const section = sectionsToRun[i];
          const isFirst = i === 0 && startsWithFirst;
          send({ type: "progress", sectionId: section.id, sectionLabel: section.label, index: skipIds.length + i + 1, total: runSections.length });

          const ping = setInterval(() => { try { send({ type: "ping" }); } catch {} }, 8000);
          let result;
          try {
            result = await generateSection(env, bodyWithTierDefaults, section, isFirst, aiStrategy);
          } finally {
            clearInterval(ping);
          }
          if (isFirst) { examData.title = result.title || ""; examData.instructions = result.instructions || []; }
          // Independent second opinion on the answer key (premium objective sections only; see _shared/answerCheck.js).
          // It can never fail the paper: any problem there just means "unchecked".
          if (tier !== "free" && section.type === "objective" && env.ANSWER_CHECK !== "off") {
            const pingCheck = setInterval(() => { try { send({ type: "ping" }); } catch {} }, 8000);
            try {
              const chk = await verifySectionKeys(env, bodyWithTierDefaults, section, result.section.questions || []);
              result.section.questions = chk.questions;
              for (const k of ["checked", "disagreed", "replaced", "disputed"]) answerCheck[k] += chk[k];
            } catch (e) { console.error("[generate-exam] answer check skipped:", e?.message); }
            finally { clearInterval(pingCheck); }
          }
          examData.sections.push(result.section);
          if (section.type === "objective") {
            (result.section.questions || []).forEach(q => {
              if (q.correctOption) examData.answerKey.push({ number: q.number, answer: q.correctOption });
            });
          }
          // The finished section rides along so the client can show the paper building up live (and keep it, in case the page is refreshed).
          // (The final "done" event stays the single source of truth for the saved/validated exam.)
          send({
            type: "section-done", sectionId: section.id, questionCount: result.section.questions.length,
            section: result.section,
            ...(isFirst ? { title: result.title || "", instructions: result.instructions || [] } : {}),
          });
        }

        const totalMarks = examData.sections.reduce((sum, s) => sum + (s.questions || []).reduce((qs, q) => qs + (Number(q.marks) || 0), 0), 0);
        const questionCount = examData.sections.reduce((sum, s) => sum + (s.questions || []).length, 0);
        await logExamGeneration(env, user.sub, { ...body, totalMarks, questionCount }, creditCost, tier);

        send({ type: "done", examData, creditsRemaining: balanceAfterDeduction, includeMarkingScheme, tier, ...(answerCheck.checked ? { answerCheck } : {}), ...(skipIds.length ? { continued: true } : {}) });
        settled = true; // delivered: the credits are spent for good
        logUsage("exam", env, { outcome: "delivered", tier, style: body.examStyle || "school", subject, sections: sectionsToRun.length, questions: questionCount, credits: creditCost, answerCheck });
      } catch (err) {
        let creditsRemaining = null;
        await refundOnce();
        if (tier !== "free" && creditCost > 0) { try { creditsRemaining = await getBalance(env, user.sub); } catch { /* the balance is a courtesy */ } }
        console.error("generate-exam (streaming) failed:", err?.stack || err?.message || err);
        logUsage("exam", env, { outcome: "failed", tier, style: body.examStyle || "school", subject, sections: sectionsToRun.length });   // a failed run still cost money
        try {
          send({
            type: "error",
            message: tier === "free"
              ? (err.message?.includes("temporarily at capacity") ? err.message : "Free generation failed. Please try again, or use Premium.")
              : "Couldn't generate the exam. Please try again. You have not been charged.",
            creditsRemaining,
          });
        } catch { /* the browser is already gone */ }
      } finally {
        try { controller.close(); } catch { /* already closed by the disconnect */ }
      }
    },
    // The browser went away (refresh, closed tab, dropped signal). Hand the credits back now, not whenever the next write fails.
    async cancel() {
      clientGone = true;
      await refundOnce();
    },
  });

  return new Response(stream, { status: 200, headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
}
