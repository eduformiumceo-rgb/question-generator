// The independent answer-key check: a second opinion that can replace or flag a question, and can never break a paper.
import { describe, it, expect, vi, afterEach } from "vitest";
import { keyLetter, buildSolverPrompt, parseSolverReply, findDisagreements, checkAndRepairObjective, MAX_REPLACEMENTS_PER_SECTION } from "../functions/_shared/answerCheck.js";
import { withUsage, addUsage, usageSummary, logUsage } from "../functions/_shared/usage.js";
import { auditExam } from "../src/paperAudit.js";
import { onRequest } from "../functions/api/generate-exam.js";
import { getBeceProfile, beceSections } from "../src/beceStyle.js";

const Q = (n, key = "B", text = `Question text ${n}`) => ({ number: n, text, marks: 1, options: ["one", "two", "three", "four"], correctOption: key });
const solver = (map) => async () => new Map(Object.entries(map).map(([k, v]) => [Number(k), v]));

describe("pure pieces", () => {
  it("reads a key letter from any common form", () => {
    expect(keyLetter({ correctOption: "b" })).toBe("B"); expect(keyLetter({ correctOption: "C. three" })).toBe("C");
    expect(keyLetter({ correctOption: "E" })).toBe(""); expect(keyLetter({})).toBe("");
  });
  it("the solver is never shown the key, and a figure brief reaches it as plain words", () => {
    const { system, user } = buildSolverPrompt([{ ...Q(1, "D", "[FIGURE: a measuring cylinder at 63 cm3]\nWhat is the volume?"), options: ["A. 61", "B. 62", "C. 63", "D. 64"] }]);
    expect(user).not.toMatch(/correctOption|answer key|Correct answer/i);
    expect(user).toContain("Figure, described in words: a measuring cylinder at 63 cm3");
    expect(user).not.toContain("[FIGURE");
    expect(user).toMatch(/A\. 61\nB\. 62\nC\. 63\nD\. 64/);     // labels are not doubled ("A. A. 61")
    expect(system).toMatch(/answer null/);
  });
  it("parses the solver's reply tolerantly and never throws", () => {
    expect([...parseSolverReply('{"answers":[{"number":1,"answer":"b"},{"number":2,"answer":null},{"number":3,"answer":"Z"}]}')]).toEqual([[1, "B"], [2, null], [3, null]]);
    expect(parseSolverReply('```json\n[{"number":1,"answer":"C"}]\n```').get(1)).toBe("C");
    ["", "not json", null, undefined, "{}", "[1,2]"].forEach(x => expect(() => parseSolverReply(x)).not.toThrow());
    expect(parseSolverReply("not json").size).toBe(0);
  });
  it("only a firm, different answer is a disagreement (unsure is not)", () => {
    const qs = [Q(1, "A"), Q(2, "B"), Q(3, "C"), Q(4, "D")];
    expect(findDisagreements(qs, new Map([[1, "A"], [2, "C"], [3, null]])).map(d => d.number)).toEqual([2]);
  });
});

describe("checkAndRepairObjective", () => {
  const qs = () => [Q(1, "A"), Q(2, "B"), Q(3, "C")];
  it("all agree: nothing is touched and no replacement is written", async () => {
    const regenerate = vi.fn();
    const r = await checkAndRepairObjective({ questions: qs(), solve: solver({ 1: "A", 2: "B", 3: "C" }), regenerate });
    expect(regenerate).not.toHaveBeenCalled();
    expect(r).toMatchObject({ checked: 3, disagreed: 0, replaced: 0, disputed: 0 });
    expect(r.questions.every(q => !q.keyCheck)).toBe(true);
  });
  it("a disagreement is replaced by a fresh question that agrees with its own key; the number and marks are kept", async () => {
    let calls = 0;
    const solve = async (list) => { calls++; return calls === 1 ? new Map([[1, "A"], [2, "C"], [3, "C"]]) : new Map(list.map(q => [q.number, keyLetter(q)])); };
    const regenerate = async () => ({ text: "FRESH question", options: ["a", "b", "c", "d"], correctOption: "D", number: 99, marks: 5 });
    const r = await checkAndRepairObjective({ questions: qs(), solve, regenerate });
    expect(r).toMatchObject({ checked: 3, disagreed: 1, replaced: 1, disputed: 0 });
    expect(r.questions[1]).toMatchObject({ text: "FRESH question", correctOption: "D", number: 2, marks: 1 });
    expect(r.questions[0].text).toBe("Question text 1");
  });
  it("if the replacement ALSO disagrees with its key, the original stays, flagged for the teacher", async () => {
    let calls = 0;
    const solve = async (list) => { calls++; return calls === 1 ? new Map([[2, "C"]]) : new Map(list.map(q => [q.number, "A"])); };
    const regenerate = async () => ({ text: "FRESH", options: ["a", "b", "c", "d"], correctOption: "D" });
    const r = await checkAndRepairObjective({ questions: qs(), solve, regenerate });
    expect(r.replaced).toBe(0); expect(r.disputed).toBe(1);
    expect(r.questions[1]).toMatchObject({ text: "Question text 2", keyCheck: "disputed" });
  });
  it("a replacement that cannot be written (error or malformed) keeps the original, flagged", async () => {
    for (const regenerate of [async () => { throw new Error("provider down"); }, async () => ({ text: "", options: [] }), async () => null]) {
      const r = await checkAndRepairObjective({ questions: qs(), solve: solver({ 2: "C" }), regenerate });
      expect(r.questions[1].keyCheck).toBe("disputed"); expect(r.replaced).toBe(0);
    }
  });
  it("COST BOUND: at most MAX replacements per section, the rest are flagged", async () => {
    const many = Array.from({ length: 12 }, (_, i) => Q(i + 1, "A"));
    const wrong = Object.fromEntries(many.map(q => [q.number, "B"]));
    const regenerate = vi.fn(async () => ({ text: "F", options: ["a", "b", "c", "d"], correctOption: "B" }));
    let calls = 0;
    const solve = async (list) => (++calls === 1 ? new Map(Object.entries(wrong).map(([k, v]) => [Number(k), v])) : new Map(list.map(q => [q.number, keyLetter(q)])));
    const r = await checkAndRepairObjective({ questions: many, solve, regenerate });
    expect(regenerate).toHaveBeenCalledTimes(MAX_REPLACEMENTS_PER_SECTION);
    expect(r.replaced).toBe(MAX_REPLACEMENTS_PER_SECTION);
    expect(r.disputed).toBe(12 - MAX_REPLACEMENTS_PER_SECTION);
  });
  it("NEVER BREAKS A PAPER: a solver that throws or returns nothing means 'unchecked', with the questions untouched", async () => {
    const input = qs();
    for (const solve of [async () => { throw new Error("timeout"); }, async () => new Map(), async () => null]) {
      const r = await checkAndRepairObjective({ questions: input, solve, regenerate: vi.fn() });
      expect(r.questions).toBe(input); expect(r.checked).toBe(0);
    }
  });
  it("'I cannot tell' (null) triggers nothing; questions without a key or enough options are not judged", async () => {
    const regenerate = vi.fn();
    const odd = [Q(1, "A"), { number: 2, text: "x", options: ["only one"], correctOption: "A" }, { number: 3, text: "y", options: ["a", "b"] }];
    const r = await checkAndRepairObjective({ questions: odd, solve: solver({ 1: null }), regenerate });
    expect(regenerate).not.toHaveBeenCalled(); expect(r.disagreed).toBe(0);
  });
});

describe("usage counter", () => {
  it("each request has its own counter and sums input, output and thinking tokens", () => {
    const a = withUsage({ X: 1 }), b = withUsage({ X: 1 });
    addUsage(a, { usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 400, thoughtsTokenCount: 100 } });
    addUsage(a, { usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 200 } });
    addUsage(a, {}); addUsage(a, null); addUsage({}, { usageMetadata: { promptTokenCount: 9 } });   // junk is ignored
    expect(usageSummary(a)).toMatchObject({ aiCalls: 2, inputTokens: 1500, outputTokens: 600, thinkingTokens: 100 });
    expect(usageSummary(b).aiCalls).toBe(0);
    expect(usageSummary(a).estUsd).toBeCloseTo((1500 * 1.5 + 700 * 7.5) / 1e6, 4);
  });
  it("logs one structured line and never throws", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    logUsage("exam", withUsage({}), { outcome: "delivered" });
    expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: "gen_usage", kind: "exam", outcome: "delivered", aiCalls: 0 });
    expect(() => logUsage("x", undefined)).not.toThrow();
    spy.mockRestore();
  });
});

describe("the audit tells the teacher about a disputed key", () => {
  it("warns on a flagged question and is silent otherwise", () => {
    const mk = (extra) => ({ sections: [{ id: "OBJ", type: "objective", questions: [{ ...Q(1, "A"), marks: 1, ...extra }] }] });
    expect(auditExam(mk({ keyCheck: "disputed" })).findings.some(f => f.code === "key-disputed")).toBe(true);
    expect(auditExam(mk({})).findings.some(f => f.code === "key-disputed")).toBe(false);
  });
});

/* ───────────── through the real handler ───────────── */
const ENV_ON = { SUPABASE_URL: "http://sb.test", SUPABASE_SERVICE_KEY: "k", JWT_SECRET: "secret", GEMINI_API_KEY: "g", ALLOWED_ORIGIN: "*" };
const b64u = (s) => Buffer.from(s).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
async function token() {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), p = b64u(JSON.stringify({ sub: "user-1", exp: Math.floor(Date.now() / 1000) + 3600 }));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `${h}.${p}.${Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${h}.${p}`))).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_")}`;
}
let calls;
/** model(kind, system, user) -> reply text (or throws to simulate a provider error). kind: "solver" | "section" */
const mockAI = (model) => {
  calls = [];
  globalThis.fetch = vi.fn(async (url, init) => {
    if (String(url).startsWith("http://sb.test")) return new Response(String(url).includes("/rpc/") ? "49" : String(url).includes("coins") ? JSON.stringify([{ balance: 50 }]) : "[]", { status: 200 });
    const b = JSON.parse(init.body), system = b.system_instruction.parts[0].text, user = b.contents.map(c => c.parts.map(p => p.text).join("")).join("\n");
    const kind = /strict examiner checking/.test(system) ? "solver" : "section";
    calls.push({ kind, system, user });
    const text = model(kind, system, user);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 500, thoughtsTokenCount: 200 } }), { status: 200 });
  });
};
const sectionJson = (system, mk) => {
  const count = Number(/EXACTLY (\d+) question/.exec(system)[1]);
  return JSON.stringify({ title: "T", instructions: [], section: { questions: Array.from({ length: count }, (_, i) => mk(i + 1)) } });
};
const solverAnswers = (user, fn) => JSON.stringify({ answers: [...user.matchAll(/Question (\d+):\n([\s\S]*?)(?=\n\nQuestion \d+:|$)/g)].map(m => ({ number: Number(m[1]), answer: fn(Number(m[1]), m[2]) })) });
const run = async (env = ENV_ON) => {
  const sections = beceSections(getBeceProfile("Science")).filter(s => s.id === "OBJ").map(s => ({ ...s, questionCount: 3 }));
  const res = await onRequest({ request: new Request("https://x.test/api/generate-exam", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}` }, body: JSON.stringify({ subject: "Science", className: "Basic 9", examStyle: "bece", tier: "premium", includeMarkingScheme: true, schoolName: "T", term: "Term 3", examType: "Mock Exam", topics: ["Mixtures"], difficulty: "Moderate", languageStyle: "Balanced", cognitiveLevels: ["Recall"], allowDiagrams: false, sections }) }), env });
  const events = (await res.text()).split("\n").filter(Boolean).map(l => JSON.parse(l));
  return { done: events.find(e => e.type === "done"), error: events.find(e => e.type === "error"), events };
};
const q = (n, text = `Original ${n}`) => ({ number: n, text, marks: 1, options: ["one", "two", "three", "four"], correctOption: "B", markingGuide: "" });
afterEach(() => vi.restoreAllMocks());

describe("through the real handler (check ON)", () => {
  it("a question the solver disputes is replaced; the answer key follows the replacement; usage is logged from the real token counts", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    mockAI((kind, system, user) => kind === "solver"
      ? solverAnswers(user, (n, block) => (/FRESH/.test(block) ? "B" : n === 2 ? "C" : "B"))
      : sectionJson(system, (n) => (/EXACTLY 1 question/.test(system) ? { ...q(n, "FRESH replacement"), number: 1 } : q(n))));
    const { done, error } = await run();
    expect(error).toBeUndefined();
    const qs = done.examData.sections[0].questions;
    expect(qs.map(x => x.text)).toEqual(["Original 1", "FRESH replacement", "Original 3"]);
    expect(qs[1].number).toBe(2);
    expect(done.examData.answerKey).toEqual([{ number: 1, answer: "B" }, { number: 2, answer: "B" }, { number: 3, answer: "B" }]);
    expect(done.answerCheck).toEqual({ checked: 3, disagreed: 1, replaced: 1, disputed: 0 });
    expect(calls.map(c => c.kind)).toEqual(["section", "solver", "section", "solver"]);
    const line = log.mock.calls.map(c => { try { return JSON.parse(c[0]); } catch { return null; } }).find(l => l?.event === "gen_usage" && l.kind === "exam");
    expect(line).toMatchObject({ outcome: "delivered", aiCalls: 4, inputTokens: 4000, outputTokens: 2000, thinkingTokens: 800, sections: 1, questions: 3 });
    expect(line.estUsd).toBeGreaterThan(0);
  });
  it("a replacement that cannot be verified leaves the original in the paper, flagged, and the paper is still delivered", async () => {
    mockAI((kind, system, user) => kind === "solver"
      ? solverAnswers(user, (n) => (n === 2 ? "C" : "B"))                          // always disputes Q2, even for the replacement
      : sectionJson(system, (n) => q(n)));
    const { done, error } = await run();
    expect(error).toBeUndefined();
    const qs = done.examData.sections[0].questions;
    expect(qs[1]).toMatchObject({ text: "Original 2", keyCheck: "disputed" });
    expect(done.answerCheck).toMatchObject({ disagreed: 1, replaced: 0, disputed: 1 });
    expect(auditExam(done.examData).findings.some(f => f.code === "key-disputed" && f.number === 2)).toBe(true);
  });
  it("NEVER BREAKS A PAPER: a solver provider error means the paper is delivered unchecked, with no charge for the failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockAI((kind, system) => { if (kind === "solver") throw new Error("boom"); return sectionJson(system, (n) => q(n)); });
    globalThis.fetch = vi.fn(async (url, init) => {
      if (String(url).startsWith("http://sb.test")) return new Response(String(url).includes("/rpc/") ? "49" : String(url).includes("coins") ? JSON.stringify([{ balance: 50 }]) : "[]", { status: 200 });
      const b = JSON.parse(init.body), system = b.system_instruction.parts[0].text;
      if (/strict examiner checking/.test(system)) return new Response("upstream failure", { status: 500 });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: sectionJson(system, (n) => q(n)) }] }, finishReason: "STOP" }] }), { status: 200 });
    });
    const { done, error } = await run();
    expect(error).toBeUndefined();
    expect(done.examData.sections[0].questions.length).toBe(3);
    expect(done.answerCheck).toBeUndefined();
  });
  it("KILL SWITCH: ANSWER_CHECK=off makes exactly the calls it made before this feature existed", async () => {
    mockAI((kind, system) => sectionJson(system, (n) => q(n)));
    const { done } = await run({ ...ENV_ON, ANSWER_CHECK: "off" });
    expect(calls.map(c => c.kind)).toEqual(["section"]);
    expect(done.answerCheck).toBeUndefined();
  });
  it("when everything agrees the cost is one extra call and nothing changes", async () => {
    mockAI((kind, system, user) => (kind === "solver" ? solverAnswers(user, () => "B") : sectionJson(system, (n) => q(n))));
    const { done } = await run();
    expect(calls.map(c => c.kind)).toEqual(["section", "solver"]);
    expect(done.answerCheck).toEqual({ checked: 3, disagreed: 0, replaced: 0, disputed: 0 });
    expect(done.examData.sections[0].questions.map(x => x.text)).toEqual(["Original 1", "Original 2", "Original 3"]);
  });
  it("a failed generation still logs what it cost", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async (url) => (String(url).startsWith("http://sb.test") ? new Response(String(url).includes("/rpc/") ? "49" : String(url).includes("coins") ? JSON.stringify([{ balance: 50 }]) : "[]", { status: 200 }) : new Response(JSON.stringify({ error: { message: "down" }, usageMetadata: { promptTokenCount: 700 } }), { status: 500 })));
    const { error } = await run();
    expect(error).toBeTruthy();
    const line = log.mock.calls.map(c => { try { return JSON.parse(c[0]); } catch { return null; } }).find(l => l?.event === "gen_usage");
    expect(line).toMatchObject({ outcome: "failed", kind: "exam" });
  });
});

describe("the server owns the section's type and label (a model that forgets to echo them must not break the paper check)", () => {
  it("REGRESSION: a section returned without `type` is still an objective section, and the audit is clean about the answer key", async () => {
    mockAI((kind, system, user) => (kind === "solver" ? solverAnswers(user, () => "B") : sectionJson(system, (n) => q(n))));   // sectionJson returns { section: { questions } }: no type, no label
    const { done } = await run();
    const sec = done.examData.sections[0];
    expect(sec.type).toBe("objective");
    expect(String(sec.label || "")).not.toBe("");
    expect(auditExam(done.examData).findings.filter(f => f.code === "key-orphan")).toEqual([]);
  });
});
