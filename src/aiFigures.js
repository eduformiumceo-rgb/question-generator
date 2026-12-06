/**
 * aiFigures.js - the AI draws the paper's figures for you, one by one, right after generation.
 *
 * For every figure slot (see partFigures.js) that has no picture and no drawing yet,
 * the server is asked for the figure (mode "draw-figure"). The server's figure engine
 * tries an exact, code-drawn TEMPLATE first (graphs, circuits, waves, apparatus, cells,
 * food webs, ...) and only then a freehand drawing that must pass a quality gate.
 * The reply is UNTRUSTED text: it is only kept if it passes the same SVG allowlist that
 * guards printing (isSafeGeneratedSVG). A failure never blocks the paper: the figure
 * keeps its placeholder, the panel says why, and the teacher can retry or add a picture.
 */
import { isSafeGeneratedSVG } from "./examTemplate.js";
import { extractFigureSlots, slotState, setSlotDiagram, aiDiagram, markFigureMissing } from "./partFigures.js";

export const MAX_AUTO_FIGURES = 15;   // bounds the AI spend of one paper (each figure is 1 to 4 model calls); "Draw the missing figures" draws the next batch on request
const CONCURRENCY = 4;

/**
 * Asks the server for one figure. The server tries an exact template first and only then a checked freehand drawing.
 * Resolves to { svg, template?, params?, source: "template" | "ai", unverified? } or throws an Error with a teacher-readable
 * message (error.reason === "needs_picture" for maps and photographs, which are never faked).
 */
export async function requestFigure({ api, token, description, context = "", subject = "", className = "", signal }) {
  let res;
  try {
    res = await fetch(api, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ mode: "draw-figure", description, context, subject, className }),
      signal,
    });
  } catch (e) {
    if (e?.name === "AbortError") throw e;
    throw new Error("Couldn't reach the server to draw this figure.", { cause: e });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const err = new Error(data.error || "Couldn't draw this figure."); err.reason = data.reason; throw err; }
  const svg = String(data.svg || "").trim();
  if (!isSafeGeneratedSVG(svg)) throw new Error("The drawing wasn't usable. Try again or add your own picture.");
  return { svg, template: data.template || null, params: data.params || null, source: data.source === "template" ? "template" : "ai", unverified: !!data.unverified };
}

/** Same call, returning only the SVG text (kept for callers that do not need the details). */
export async function requestFigureSVG(opts) {
  return (await requestFigure(opts)).svg;
}

/** Builds the diagram object stored on a part or question from a server reply. */
export const diagramFromReply = (description, r) => aiDiagram(description, r.svg, { source: r.source, template: r.template, params: r.params, unverified: r.unverified });

/**
 * Draws every figure that is still empty. Calls onSlot(key, "drawing" | "done" | "failed" | "needs_picture") as it goes
 * so the panel can show progress. A failed figure is tried once more before it is given up on.
 * Returns how many were drawn.
 */
export async function autoDrawFigures({ examData, setExamData, api, token, subject, className, onSlot = () => {}, signal }) {
  const todo = extractFigureSlots(examData).filter(s => slotState(s) === "empty" && s.description).slice(0, MAX_AUTO_FIGURES);
  let drawn = 0, next = 0;
  const worker = async () => {
    while (next < todo.length) {
      if (signal?.aborted) return;
      const slot = todo[next++];
      onSlot(slot.key, "drawing");
      let done = false;
      for (let attempt = 1; attempt <= 2 && !done; attempt++) {
        try {
          const r = await requestFigure({ api, token, description: slot.description, context: slot.context, subject, className, signal });
          setSlotDiagram(setExamData, slot, diagramFromReply(slot.description, r));
          drawn++; done = true;
          onSlot(slot.key, "done");
        } catch (e) {
          if (e?.name === "AbortError") return;
          if (e?.reason === "needs_picture") { markFigureMissing(setExamData, slot); onSlot(slot.key, "needs_picture"); done = true; }   // retrying cannot help
          else if (attempt === 2) { markFigureMissing(setExamData, slot); onSlot(slot.key, "failed"); }
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker));
  return drawn;
}
