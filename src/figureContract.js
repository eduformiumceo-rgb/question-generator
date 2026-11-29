/**
 * figureContract.js - the rule that no question may point at a figure that does not exist.
 *
 * A real BECE / WASSCE science paper is full of "Study the diagram below ...". The generator used to
 * depend on the model remembering to emit a figure each time; when it forgot, the question printed
 * with a missing picture and nothing noticed. This module makes the rule explicit and checkable:
 *
 *   referencesFigure(text)     does this text point at a figure ("the diagram below", "Figure 2 shows")?
 *   ownFigure(q)               does the question carry its own figure ([FIGURE: ...] line, diagram, picture)?
 *   findFigureGaps(questions)  which questions refer to a figure that is not there
 *   impliedFigure(q)           a drawing brief rebuilt from the question itself, so a gap can still be filled
 *   figureRulesBlock(cfg, sec) the prompt text that tells the model how to supply figures
 *
 * Pure functions, no imports. Mirrored byte-for-byte to functions/_shared/ (see scripts/sync-shared.mjs):
 * the server uses it to make the model fix a section, the browser uses it to draw whatever is still missing.
 */

const NOUN = "(?:diagram|figure|fig\\.?|graph|sketch|map|circuit|chart|picture|illustration|drawing|apparatus|set-?up|photograph|food web|food chain|histogram|ogive|flow ?chart)";
const MOD = "(?:[\\w-]+\\s+){0,2}";
const FIGURE_LINE = /^\s*\[FIGURE[^\]]*\]\s*$/i;

// the question introduces a figure that should sit with it ("the diagram below", "Figure 1 shows")
const FORWARD = [
  new RegExp(`\\b${NOUN}\\s+(?:below|opposite|overleaf|on the (?:left|right))\\b`, "i"),
  new RegExp(`\\b(?:following|below)\\s+(?!(?:is|are|a|an|of|the)\\b)(?:[\\w-]+\\s+)?${NOUN}\\b`, "i"),   // "the following circuit diagram", not "the following is a diagram"
  new RegExp(`\\b${NOUN}\\s*\\d+[a-z]?(?:\\([a-z]\\))?\\s+(?:shows?|is|are|represents?|illustrates?|gives?|below)\\b`, "i"),
  new RegExp(`\\b(?:shown|illustrated|drawn|given|represented)\\s+(?:below|in\\s+(?:the\\s+)?${MOD}${NOUN})\\b`, "i"),
];
// the question uses a figure it does not introduce ("in the diagram", "the graph above", "study the circuit")
const NEUTRAL = [
  new RegExp(`\\b(?:study|examine|observe|look at|refer to|use|using|from|in|on|with the help of)\\s+(?:the|this)\\s+${MOD}${NOUN}\\b(?!\\s+paper)`, "i"),
  new RegExp(`\\b${NOUN}\\s+above\\b`, "i"),
  new RegExp(`\\bthe\\s+above\\s+${MOD}${NOUN}\\b`, "i"),
];
// "Draw a diagram of ...", "Sketch a graph ...": the CANDIDATE draws it, so no figure is owed
const DRAW_TASK = new RegExp(`\\b(?:draw|sketch|construct|plot|make|illustrate|represent|show)\\b[^.?!\\n]{0,60}\\b(?:a|an|your|any|one)\\s+${MOD}${NOUN}\\b`, "i");

const clean = (v) => String(v ?? "");
const stripFigureLines = (t) => clean(t).split("\n").filter(l => !FIGURE_LINE.test(l)).join("\n");

/** "forward" | "neutral" | null */
export function referencesFigure(text) {
  const sentences = stripFigureLines(text).replace(/\{\{|\}\}|\*\*/g, "").split(/[.?!:]\s+|\n+/);
  let kind = null;
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s || DRAW_TASK.test(s)) continue;
    if (FORWARD.some(r => r.test(s))) return "forward";
    if (!kind && NEUTRAL.some(r => r.test(s))) kind = "neutral";
  }
  return kind;
}

const isObj = (v) => v && typeof v === "object";
const parts = (q) => (Array.isArray(q?.parts) ? q.parts.filter(isObj) : []);
const subs = (p) => (Array.isArray(p?.subparts) ? p.subparts.filter(isObj) : []);

/** Everything a pupil reads in the question, figure lines excluded. */
export function questionText(q) {
  const chunks = [clean(q?.text)];
  parts(q).forEach(p => { chunks.push(clean(p.text)); subs(p).forEach(sp => chunks.push(clean(sp.text))); });
  (Array.isArray(q?.options) ? q.options : []).forEach(o => chunks.push(clean(o)));
  return chunks.map(stripFigureLines).join("\n");
}

const hasFigureLine = (t) => clean(t).split("\n").some(l => FIGURE_LINE.test(l));
const hasImage = (o) => !!(o?.image?.src);

/** True when the question (or one of its parts) already carries a figure. */
export function ownFigure(q) {
  if (!q) return false;
  if (q.diagram?.needed || hasImage(q) || hasFigureLine(q.text)) return true;
  return parts(q).some(p => p.diagram?.needed || hasImage(p) || hasFigureLine(p.text) || subs(p).some(sp => hasFigureLine(sp.text)));
}

/**
 * Questions that refer to a figure that is not there.
 * In an objective section a group of questions shares one figure, so a question that merely USES the figure
 * ("in the diagram above") is covered by one of the previous few questions; a question that INTRODUCES one
 * ("the diagram below shows") must carry its own.
 */
export function findFigureGaps(questions, { objective = false, window = 6 } = {}) {
  const gaps = [];
  let lastFig = -Infinity;
  (Array.isArray(questions) ? questions : []).forEach((q, i) => {
    if (!isObj(q)) return;
    if (ownFigure(q)) { lastFig = i; return; }
    const ref = referencesFigure(questionText(q));
    if (!ref) return;
    if (objective && ref === "neutral" && i - lastFig <= window) return;
    gaps.push({ index: i, number: q?.number ?? i + 1, kind: ref });
    lastFig = i;   // once this gap is filled the question owns a figure, so a later "in the diagram above" is covered by it (one drawing, not two)
  });
  return gaps;
}

const oneLine = (s, n) => clean(s).replace(/\s+/g, " ").trim().slice(0, n);

/**
 * A drawing brief rebuilt from the question, for a figure the model referred to but never described.
 * `context` carries the whole question and the correct answer so the drawing agrees with the key without giving it away.
 * @returns {{ description: string, context: string }}
 */
export function impliedFigure(q) {
  const body = questionText(q);
  const sentences = body.replace(/\*\*|\{\{|\}\}/g, "").split(/[.?!:]\s+|\n+/).map(s => s.trim()).filter(Boolean);
  const hit = sentences.find(s => FORWARD.some(r => r.test(s)) || NEUTRAL.some(r => r.test(s))) || sentences[0] || "";
  const opts = Array.isArray(q?.options) ? q.options : [];
  const key = typeof q?.correctOption === "string" ? q.correctOption.trim().toUpperCase() : "";
  const keyText = key && /^[A-D]$/.test(key) ? opts[key.charCodeAt(0) - 65] : "";
  const context = [
    `Question: ${oneLine(stripFigureLines(q?.text), 700)}`,
    parts(q).length ? `Parts: ${oneLine(parts(q).map(p => `(${p.label}) ${stripFigureLines(p.text)}`).join(" "), 500)}` : "",
    opts.length ? `Options: ${opts.map((o, i) => `${String.fromCharCode(65 + i)}. ${oneLine(o, 80)}`).join(" | ")}` : "",
    keyText ? `Correct answer: ${key}. ${oneLine(keyText, 80)} (the figure must agree with this, but must not label or state it)` : "",
  ].filter(Boolean).join("\n").slice(0, 1400);
  return { description: oneLine(`The figure that this question refers to: "${hit}"`, 480), context };
}

/** Maps and photographs cannot be drawn accurately by a model or a template: say so honestly instead of faking one. */
export const NEEDS_REAL_PICTURE = /\b(?:map of|photograph|photo of|portrait|satellite|aerial view|picture of (?:a |an |the )?(?:person|man|woman|chief|president|building))\b/i;

/** The prompt text that tells the model how to supply figures. Empty when the teacher switched diagrams off. */
export function figureRulesBlock(cfg, section) {
  if (cfg?.allowDiagrams === false) return "";
  const obj = section?.type === "objective";
  return `

FIGURES (mandatory)
- If a question can only be answered by looking at a picture (it says "the diagram below", "in the figure", "Figure 1 shows", "study the graph", "the circuit shown"), put that picture on its own line as [FIGURE: what it shows] at the point where it appears (if this paper's own instructions number its figures, use that numbered form instead, e.g. [FIGURE 1(a): ...]). Never refer to a figure without writing its [FIGURE: ...] line. Never write "diagram below" or "figure above" unless a [FIGURE] line exists in that question${obj ? " or in the first question of its group" : ""}.
- Describe every figure so that it can be drawn without seeing the question: each object and where it sits, every number with its unit, and a single capital letter (A, B, C, ...) on each part the candidate must identify. NEVER write the name of a part the candidate must identify. The figure must agree with the correct answer without stating it.
- Prefer figures that can be drawn exactly: a graph with its points, a circuit, a wave, a food chain or food web, a measuring cylinder, thermometer or ruler reading, forces on an object, a lens ray diagram, laboratory apparatus (filtration, distillation, collecting a gas over water, evaporating a solution), a plant or animal cell, a triangle, a circle, a Venn diagram, a number line, a bar, line or pie chart.
- Do not add a figure to a question that can be answered without one.${obj ? "\n- A group of questions that share one figure puts the [FIGURE] line in the FIRST question only; later questions of the group say \"in the figure above\"." : ""}`;
}
