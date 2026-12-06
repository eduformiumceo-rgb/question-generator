/**
 * answerCheck.js - an independent second opinion on every objective answer key.
 *
 * A generated question can carry a wrong key. In teacher mode the teacher may catch it; a student never will.
 * After a section is written, a SECOND model call solves every question WITHOUT seeing the key. Where it disagrees:
 *   1. the question is replaced by a fresh one (a limited number per section, to bound cost), and the
 *      replacement must itself agree with its key;
 *   2. if the replacement also disagrees (or none could be written), the ORIGINAL stays in the paper but is flagged
 *      `keyCheck: "disputed"`, so the paper audit tells the teacher to confirm the answer before printing.
 *
 * Design rules:
 *   - The check can never break a paper: any failure (timeout, bad JSON, provider error) means "unchecked", never "invalid".
 *   - The solver may be wrong too, so a disagreement is a reason to look again, never proof. "I cannot tell" (null) is ignored.
 *   - Pure logic with injected `solve` / `regenerate`, so it is tested without any network.
 */

export const MAX_REPLACEMENTS_PER_SECTION = 5;

const LETTERS = ["A", "B", "C", "D"];
const stripLabel = (o) => String(o ?? "").replace(/^\s*[A-Da-d][.):]\s+/, "").trim();
/** "B", "b", "B. grass" -> "B"; anything else -> "" */
export const keyLetter = (q) => {
  const c = String(q?.correctOption ?? "").trim().charAt(0).toUpperCase();
  return LETTERS.includes(c) ? c : "";
};

/** A question as the solver sees it: the figure brief becomes plain words, and there is NO answer key anywhere. */
function questionBlock(q) {
  const text = String(q?.text ?? "")
    .split("\n")
    .map(l => (/^\s*\[FIGURE[^\]:]*:\s*([^\]]*)\]\s*$/i.exec(l) ? `(Figure, described in words: ${/^\s*\[FIGURE[^\]:]*:\s*([^\]]*)\]\s*$/i.exec(l)[1]})` : l))
    .join("\n").slice(0, 900);
  const opts = (Array.isArray(q?.options) ? q.options : []).slice(0, 4).map((o, i) => `${LETTERS[i]}. ${stripLabel(o).slice(0, 220)}`).join("\n");
  return `Question ${q.number}:\n${text}\n${opts}`;
}

export function buildSolverPrompt(questions) {
  const system = `You are a strict examiner checking a school objective test. For each question, work out the single correct option yourself, using only the question and its options (a figure is described in words).
Do not guess. If a question is ambiguous, has no correct option, has more than one defensible option, or cannot be answered from the text given, answer null for it.
Reply with ONLY a JSON object, nothing else: {"answers":[{"number":1,"answer":"B"},{"number":2,"answer":null}]}`;
  return { system, user: questions.map(questionBlock).join("\n\n") };
}

/** Tolerant parse of the solver's reply into Map(number -> "A".."D" | null). Never throws. */
export function parseSolverReply(raw) {
  const out = new Map();
  let data;
  try { data = typeof raw === "string" ? JSON.parse(raw.replace(/^```(?:json)?|```$/gim, "").trim()) : raw; } catch { return out; }
  const list = Array.isArray(data) ? data : Array.isArray(data?.answers) ? data.answers : [];
  list.forEach(a => {
    const n = Number(a?.number);
    if (!Number.isFinite(n)) return;
    const c = String(a?.answer ?? "").trim().charAt(0).toUpperCase();
    out.set(n, LETTERS.includes(c) ? c : null);
  });
  return out;
}

/** Questions whose key differs from the solver's firm answer. Unsure (null/missing) answers are not disagreements. */
export function findDisagreements(questions, solved) {
  const bad = [];
  questions.forEach((q, index) => {
    const key = keyLetter(q), got = solved.get(Number(q.number));
    if (key && got && got !== key) bad.push({ index, number: q.number, key, solver: got });
  });
  return bad;
}

/**
 * @param {object} p
 * @param {object[]} p.questions            the section's objective questions
 * @param {(qs: object[]) => Promise<Map>}  p.solve        independent solver (never shown the key)
 * @param {(q: object) => Promise<object>}  p.regenerate   writes ONE fresh replacement for q
 * @returns {Promise<{questions: object[], checked: number, disagreed: number, replaced: number, disputed: number}>}
 */
export async function checkAndRepairObjective({ questions, solve, regenerate, maxReplacements = MAX_REPLACEMENTS_PER_SECTION }) {
  const none = { questions, checked: 0, disagreed: 0, replaced: 0, disputed: 0 };
  const withKey = questions.filter(q => keyLetter(q) && Array.isArray(q.options) && q.options.length >= 2);
  if (!withKey.length) return none;
  let solved;
  try { solved = await solve(withKey); } catch { return none; }          // unchecked, never invalid
  if (!solved || !solved.size) return none;

  const bad = findDisagreements(questions, solved);
  const result = questions.map(q => ({ ...q }));
  let replaced = 0, disputed = 0;

  const toTry = bad.slice(0, maxReplacements), rest = bad.slice(maxReplacements);
  const fresh = [];
  for (const b of toTry) {
    try {
      const r = await regenerate(questions[b.index]);
      if (r && r.text && Array.isArray(r.options) && r.options.length >= 2 && keyLetter(r)) fresh.push({ b, q: { ...r, number: questions[b.index].number, marks: questions[b.index].marks ?? r.marks } });
      else disputed += mark(result, b.index);
    } catch { disputed += mark(result, b.index); }
  }
  if (fresh.length) {
    let again = new Map();
    try { again = await solve(fresh.map(f => f.q)); } catch { /* the replacements stay unverified: keep the originals, flagged */ }
    fresh.forEach(({ b, q }) => {
      const got = again.get(Number(q.number)), key = keyLetter(q);
      if (got && key && got === key) { result[b.index] = q; replaced++; }       // the replacement agrees with its own key
      else disputed += mark(result, b.index);                                    // keep the original, flagged for the teacher
    });
  }
  rest.forEach(b => { disputed += mark(result, b.index); });
  return { questions: result, checked: withKey.length, disagreed: bad.length, replaced, disputed };
}

function mark(result, index) { result[index] = { ...result[index], keyCheck: "disputed" }; return 1; }
