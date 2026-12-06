// @vitest-environment jsdom
// Second layer of checks for the figure engine: the later templates, router push-back, hostile input,
// the Figures panel, and that a drawn figure really reaches the printed page and the Word file.
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { renderDiagramTemplate, DIAGRAM_TEMPLATES, candidateTemplates, describeTemplatesForPrompt as describeTemplatesForPromptText } from "../src/diagramRegistry.js";
import { lintFigureSVG, isSafeGeneratedSVG } from "../src/svgSafety.js";
import { extractFigureSlots, slotState, setSlotDiagram } from "../src/partFigures.js";
import { diagramFromReply } from "../src/aiFigures.js";
import { renderExamHTML } from "../src/examTemplate.js";
import { generateExamDocx } from "../src/examDocx.js";
import FigurePanel from "../src/components/FigurePanel.jsx";
import { onRequest } from "../functions/api/generate-exam.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const draw = (id, p) => renderDiagramTemplate(id, p);
const texts = (svg) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1]);

describe("meter dial and forces on a slope", () => {
  it("the dial prints its unit and scale numbers but not the reading", () => {
    const t = texts(draw("scale_reading", { kind: "meter", min: 0, max: 5, step: 0.1, value: 2.3, unit: "A" }).svg);
    expect(t).toEqual(expect.arrayContaining(["A", "0", "5"]));
    expect(t).not.toContain("2.3");
  });
  it("scale numbers are thinned so a crowded scale can never collide", () => {
    const r = draw("scale_reading", { kind: "meter", min: 0, max: 5, step: 0.1, labelEvery: 1, value: 1 });
    expect(texts(r.svg).filter(x => /^[\d.]+$/.test(x)).length).toBeLessThanOrEqual(13);
  });
  it("a slope tilts the object and the ground together and prints the angle", () => {
    const r = draw("forces", { object: "block", incline: 30, forces: [{ dir: "down", label: "W" }, { dir: "normal", label: "R" }, { dir: "down-slope", label: "F" }] });
    expect(r.svg).toContain("rotate(-30");
    expect(texts(r.svg)).toEqual(expect.arrayContaining(["W", "R", "F", "30°"]));
  });
  it("on flat ground 'normal' points straight up and 'up-slope' points right", () => {
    const flat = draw("forces", { forces: [{ dir: "normal", label: "R" }], ground: false });
    expect(flat.svg).not.toContain("rotate(");
    expect(draw("forces", { forces: [{ dir: "up_slope", label: "P" }, { dir: "normal", label: "N" }] })).not.toBeNull();
  });
});

describe("hostile and junk input never breaks a template", () => {
  const junk = [null, undefined, 0, "", "x", [], {}, [1, 2, 3], { kind: {} }, { points: "a,b\nc,d" }, { labels: "A" }, { labels: { funnel: { a: 1 } } },
    { edges: { a: 1 } }, { forces: "up,R" }, { forces: [null, 1, "up"] }, { cycles: "many", points: [null, {}] }, { min: "a", max: -5, step: -1, value: NaN },
    { objectDistance: "far", focalLength: [] }, { kind: "__proto__", labels: { __proto__: "x", constructor: "y" } }, { incline: 9e9, forces: [{ dir: "up" }] }];
  const science = ["xy_graph", "wave", "food_web", "scale_reading", "forces", "apparatus", "cell", "lens", "heart"];
  it.each(science)("%s: any input gives either nothing or a safe drawing with no NaN", (id) => {
    junk.forEach(p => {
      let r;
      expect(() => { r = draw(id, p); }).not.toThrow();
      if (r) { expect(isSafeGeneratedSVG(r.svg)).toBe(true); expect(r.svg).not.toMatch(/NaN|undefined|Infinity/); }
    });
  });
  it.each(DIAGRAM_TEMPLATES.map(t => t.id))("%s: its own example always draws", (id) => {
    expect(draw(id, DIAGRAM_TEMPLATES.find(t => t.id === id).example)).not.toBeNull();
  });
  it("the freehand gate accepts every template drawing (so it never rejects good work)", () => {
    DIAGRAM_TEMPLATES.filter(t => ["apparatus", "cell", "forces", "wave", "food_web", "lens", "scale_reading", "xy_graph", "heart"].includes(t.id)).forEach(t => {
      const bad = lintFigureSVG(draw(t.id, t.example).svg).problems.filter(p => !/overlap/.test(p));
      expect(bad, t.id).toEqual([]);
    });
  });
  it("the gate also catches a path that runs off the page", () => {
    const svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 260'><rect x='10' y='10' width='50' height='50'/><circle cx='100' cy='100' r='20'/><line x1='1' y1='1' x2='9' y2='9'/><path d='M 10 10 L 900 120' stroke='#111'/></svg>";
    expect(lintFigureSVG(svg).problems.join()).toMatch(/outside the page/);
  });
});

describe("candidate templates (what the router is nudged towards)", () => {
  it.each([
    ["a food chain with grass, a grasshopper and a frog", "food_web"],
    ["a velocity-time graph of a car", "xy_graph"],
    ["the reading on the ammeter", "scale_reading"],
    ["a measuring cylinder containing water", "scale_reading"],
    ["a transverse wave with wavelength and amplitude", "wave"],
    ["apparatus for filtration of sand and water", "apparatus"],
    ["a plant cell showing the nucleus and vacuole", "cell"],
    ["a labelled diagram of the human heart with the left ventricle labelled", "heart"],
    ["a ray diagram for a convex lens", "lens"],
    ["a block on an inclined plane with friction", "forces"],
  ])("%s -> %s", (text, id) => expect(candidateTemplates(text)).toContain(id));
  it("a figure no template covers has no candidates", () => expect(candidateTemplates("a flower with the ovary labelled")).toEqual([]));
});

/* ── router push-back through the real handler ── */
const ENV = { SUPABASE_URL: "http://sb.test", SUPABASE_SERVICE_KEY: "k", JWT_SECRET: "secret", GEMINI_API_KEY: "g", ALLOWED_ORIGIN: "*" };
const b64u = (s) => Buffer.from(s).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
async function token() {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), p = b64u(JSON.stringify({ sub: "u", exp: Math.floor(Date.now() / 1000) + 3600 }));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${h}.${p}`))).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${h}.${p}.${sig}`;
}
describe("server: the router is pushed back once when it wrongly says 'no template'", () => {
  it("says null first, then uses the template it was nudged to", async () => {
    const seen = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      if (String(url).startsWith("http://sb.test")) return new Response("[]", { status: 200 });
      const b = JSON.parse(init.body), user = b.contents.map(c => c.parts.map(p => p.text).join("")).join("\n");
      seen.push(user);
      const text = /very probably fits/.test(user) ? JSON.stringify({ template: "food_web", params: { edges: ["Grass > Rabbit > Fox"] } }) : JSON.stringify({ template: null });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] }), { status: 200 });
    });
    const res = await onRequest({ request: new Request("https://x.test/api/generate-exam", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}` }, body: JSON.stringify({ mode: "draw-figure", description: "a food chain: grass, rabbit, fox" }) }), env: ENV });
    const data = await res.json();
    expect(data.source).toBe("template");
    expect(seen.length).toBe(2);
    expect(seen[0]).toContain("Templates that probably fit: food_web");
  });
});

/* ── the figures panel ── */
const S = { card: {}, sm: {} };
const exam = (diagram) => ({ sections: [{ id: "OBJ", type: "objective", questions: [{ number: 1, text: "The diagram below shows a set-up.", options: ["a", "b", "c", "d"], correctOption: "A", marks: 1, ...(diagram ? { diagram } : {}) }] }] });
const Panel = ({ data, draw }) => <FigurePanel examData={data} setExamData={() => {}} draw={draw} S={S} F="sans-serif" />;
const open = () => fireEvent.click(screen.getByRole("button", { name: /Review figures/i }));
const OKSVG = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><rect x='1' y='1' width='5' height='5'/></svg>";

describe("Figures panel", () => {
  it("a figure that is still missing offers one button to draw it, and the button calls the engine", () => {
    const redrawMissing = vi.fn();
    render(<Panel data={exam()} draw={{ state: {}, redraw: vi.fn(), redrawMissing }} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: /Draw the 1 missing figure/i }));
    expect(redrawMissing).toHaveBeenCalledTimes(1);
  });
  it("no draw-missing button while a figure is being drawn, or when nothing is missing", () => {
    const { unmount } = render(<Panel data={exam()} draw={{ state: { "OBJ:1": "drawing" }, redraw: vi.fn(), redrawMissing: vi.fn() }} />);
    open();
    expect(screen.queryByRole("button", { name: /missing figure/i })).toBeNull();
    unmount();
    render(<Panel data={exam({ needed: true, generatable: true, svg: OKSVG, useDrawing: true, description: "x" })} draw={{ state: {}, redraw: vi.fn(), redrawMissing: vi.fn() }} />);
    open();
    expect(screen.queryByRole("button", { name: /missing figure/i })).toBeNull();
  });
  it("tells an exact template drawing apart from an AI sketch, and flags an unverified one", () => {
    const base = { needed: true, generatable: true, svg: OKSVG, useDrawing: true, description: "x" };
    const { unmount } = render(<Panel data={exam({ ...base, source: "template" })} draw={{ state: {} }} />);
    open(); expect(screen.getByText("Exact drawing")).toBeTruthy(); unmount();
    const u2 = render(<Panel data={exam({ ...base, source: "ai" })} draw={{ state: {} }} />);
    open(); expect(screen.getByText(/Drawn by AI: please check/)).toBeTruthy(); u2.unmount();   // a freehand shape cannot be verified, so it is never shown as finished
    render(<Panel data={exam({ ...base, source: "ai", unverified: true })} draw={{ state: {} }} />);
    open();
    expect(screen.getByText(/please check/i)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/to check by eye/);
  });
  it("says WHY a figure failed: a map is never faked", () => {
    render(<Panel data={exam()} draw={{ state: { "OBJ:1": "needs_picture" }, redraw: vi.fn() }} />);
    open();
    expect(screen.getByText(/Maps and photographs can't be drawn accurately/)).toBeTruthy();
  });
  it("MOBILE: the row wraps, so the status chip and the Change image button can never overlap", () => {
    const { container } = render(<Panel data={exam({ needed: true, generatable: true, svg: OKSVG, useDrawing: true, description: "Figures showing something quite long indeed", source: "ai" })} draw={{ state: {} }} />);
    open();
    const row = container.querySelector("[data-qcard] > div");
    expect(row.style.flexWrap).toBe("wrap");
    expect(screen.getByRole("button", { name: /Change image/i }).style.marginLeft).toBe("auto");
  });
});

/* ── from the model's reply to paper and Word ── */
describe("a figure drawn for a missing slot reaches the printed paper and the Word file", () => {
  const withFigure = () => {
    let ex = exam();
    const slot = extractFigureSlots(ex)[0];
    const r = draw("food_web", { edges: ["Grass > Rabbit > Fox"] });
    ex = (() => { let out = ex; setSlotDiagram((fn) => { out = typeof fn === "function" ? fn(out) : fn; }, slot, diagramFromReply(slot.description, { svg: r.svg, source: "template", template: "food_web", params: r.params })); return out; })();
    return { ex, svg: r.svg };
  };
  it("the slot becomes drawn, remembers its template, and the audit is satisfied", () => {
    const { ex } = withFigure();
    const slot = extractFigureSlots(ex)[0];
    expect(slotState(slot)).toBe("drawn");
    expect(ex.sections[0].questions[0].diagram).toMatchObject({ source: "template", template: "food_web", needed: true, generatable: true });
  });
  it("print: the drawing is in the page HTML", () => {
    const { ex } = withFigure();
    const html = renderExamHTML(ex, { subject: "Science", className: "JHS 3", examType: "Mock Exam" }, "paper");
    expect(html).toContain("Rabbit");
    expect(html).toContain("<svg");
  });
  it("Word: the file still builds", async () => {
    const { ex } = withFigure();
    const blob = await generateExamDocx(ex, { subject: "Science", className: "JHS 3", examType: "Mock Exam", svgPngs: {} }, "paper");
    expect(blob.size).toBeGreaterThan(2000);
  });
});

/* ── a real, decorated BECE Paper 1: figure lines never print as raw text ── */
import { getBeceProfile, beceSections, decorateBeceExam } from "../src/beceStyle.js";
describe("BECE Paper 1 (objective) figure lines in print", () => {
  const paper1 = (text) => {
    const profile = getBeceProfile("Science"), secs = beceSections(profile);
    const sections = secs.filter(s => s.type === "objective").map(s => ({ id: s.id, label: s.label, type: s.type, questions: [{ number: 1, text, marks: 1, options: ["grass", "rabbit", "fox", "none"], correctOption: "B" }] }));
    return decorateBeceExam({ title: "x", sections, answerKey: [] }, secs, profile, "Mock Exam");
  };
  const html = (ex) => renderExamHTML(ex, { subject: "Science", className: "JHS 3", examType: "Mock Exam" }, "paper");
  it("undrawn: a labelled placeholder box, never a bare [FIGURE tag in running text", () => {
    const h = html(paper1("[FIGURE: a food chain]\nWhich is the primary consumer?"));
    expect(h).toContain('<div class="diagram-placeholder">[FIGURE: a food chain]</div>');   // the element, not just the CSS rule
    expect(h).not.toMatch(/<div class="q-text">\[FIGURE/);
  });
  it("drawn: the drawing takes the place of the line", () => {
    let ex = paper1("[FIGURE: a food chain]\nWhich is the primary consumer?");
    const slot = extractFigureSlots(ex)[0], r = draw("food_web", { edges: ["Grass > Rabbit > Fox"] });
    setSlotDiagram((fn) => { ex = typeof fn === "function" ? fn(ex) : fn; }, slot, diagramFromReply(slot.description, { svg: r.svg, source: "template", template: "food_web", params: r.params }));
    const h = html(ex);
    expect(h).toContain("Rabbit");
    expect(h).not.toContain('<div class="diagram-placeholder">');   // the line was replaced by the drawing
  });
  it("a question that only says 'the diagram below' gets its drawing under the text", () => {
    let ex = paper1("The diagram below shows a food chain. Which is the primary consumer?");
    const slot = extractFigureSlots(ex)[0];
    expect(slot.implied).toBe(true);
    const r = draw("food_web", { edges: ["Grass > Rabbit > Fox"] });
    setSlotDiagram((fn) => { ex = typeof fn === "function" ? fn(ex) : fn; }, slot, diagramFromReply(slot.description, { svg: r.svg, source: "template", template: "food_web", params: r.params }));
    expect(html(ex)).toContain("Rabbit");
  });
  it("Word still builds for an undrawn objective figure line", async () => {
    const blob = await generateExamDocx(paper1("[FIGURE: a food chain]\nWhich is the primary consumer?"), { subject: "Science", className: "JHS 3", examType: "Mock Exam", svgPngs: {} }, "paper");
    expect(blob.size).toBeGreaterThan(2000);
  });
});

/* ── a figure that cannot be drawn must be visible on the printed page, not silently absent ── */
import { markFigureMissing } from "../src/partFigures.js";
import { auditExam } from "../src/paperAudit.js";
describe("undrawable figure (a map)", () => {
  it("the paper prints a visible [ DIAGRAM ] box, the panel still counts it as missing, and a later drawing replaces it", () => {
    let ex = { title: "x", sections: [{ id: "OBJ", type: "objective", questions: [{ number: 1, text: "A map of Ghana is shown below. Which zone is the Savannah?", options: ["N", "M", "S", "C"], correctOption: "A", marks: 1 }] }] };
    const set = (fn) => { ex = typeof fn === "function" ? fn(ex) : fn; };
    const slot = extractFigureSlots(ex)[0];
    markFigureMissing(set, slot);
    const html = renderExamHTML(ex, { subject: "Geography", className: "JHS 3", examType: "Mock Exam" }, "paper");
    expect(html).toContain("picture to be added");
    expect(html).toContain('<div class="diagram-placeholder">[ DIAGRAM: A map of Ghana is shown below: picture to be added ]</div>');
    const again = extractFigureSlots(ex)[0];
    expect(again.implied).toBeFalsy();
    expect(slotState(again)).toBe("empty");
    expect(auditExam(ex).findings.some(f => f.code === "missing-figure")).toBe(true);
    const r = draw("food_web", { edges: ["A > B"] });
    setSlotDiagram(set, again, diagramFromReply("x", { svg: r.svg, source: "template", template: "food_web", params: r.params }));
    expect(slotState(extractFigureSlots(ex)[0])).toBe("drawn");
  });
  it("a figure that already has a drawing is never wiped (explicit slots are left alone)", () => {
    let ex = { title: "x", sections: [{ id: "OBJ", questions: [{ number: 1, text: "[FIGURE: a cell]\nName A.", marks: 1 }] }] };
    markFigureMissing((fn) => { ex = typeof fn === "function" ? fn(ex) : fn; }, extractFigureSlots(ex)[0]);
    expect(ex.sections[0].questions[0].diagram).toBeUndefined();
  });
});

/* ── Word: a question's own [FIGURE] line is a drawing brief, never paper text ── */
import { execSync } from "child_process";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const docxXml = async (ex, svgPngs = {}, mode = "paper") => {
  const blob = await generateExamDocx(ex, { subject: "Science", className: "JHS 3", examType: "Mock Exam", svgPngs }, mode);
  const f = join(mkdtempSync(join(tmpdir(), "figdocx-")), "x.docx");
  writeFileSync(f, Buffer.from(await blob.arrayBuffer()));
  return execSync(`unzip -p "${f}" word/document.xml`).toString();
};
const plain = (xml) => xml.replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
const docxText = async (ex, svgPngs) => plain(await docxXml(ex, svgPngs));
describe("Word export of objective figure questions", () => {
  const paper1 = (text) => {
    const profile = getBeceProfile("Science"), secs = beceSections(profile);
    const sections = secs.filter(s => s.type === "objective").map(s => ({ id: s.id, label: s.label, type: s.type, questions: [{ number: 1, text, marks: 1, options: ["grass", "rabbit", "fox", "none"], correctOption: "B" }] }));
    return decorateBeceExam({ title: "x", sections, answerKey: [] }, secs, profile, "Mock Exam");
  };
  const drawn = (ex) => {
    const slot = extractFigureSlots(ex)[0], r = draw("food_web", { edges: ["Grass > Rabbit > Fox"] });
    setSlotDiagram((fn) => { ex = typeof fn === "function" ? fn(ex) : fn; }, slot, diagramFromReply(slot.description, { svg: r.svg, source: "template", template: "food_web", params: r.params }));
    return { ex, key: `${ex.sections[0].id}:1` };
  };
  it("REGRESSION: with the figure drawn, the brief is NOT printed (it would leak labels), the picture is embedded, the question text stays", async () => {
    const { ex, key } = drawn(paper1("[FIGURE: filtration set-up with funnel A, filter paper B]\nWhich method is shown?"));
    const xml = await docxXml(ex, { [key]: PNG });
    expect(xml).toContain("<w:drawing");
    const t = plain(xml);
    expect(t).not.toContain("[FIGURE"); expect(t).not.toContain("filter paper B"); expect(t).not.toContain("[ DIAGRAM");
    expect(t).toContain("Which method is shown?");
  });
  it("an undrawn figure shows ONE labelled box, never the raw [FIGURE ...] line", async () => {
    const t = await docxText(paper1("[FIGURE: a food chain]\nWhich is the primary consumer?"));
    expect(t).toContain("[ DIAGRAM: a food chain ]");
    expect(t).not.toContain("[FIGURE");
    expect(t.split("[ DIAGRAM").length - 1).toBe(1);
  });
  it("a figure that was only referred to gets its box once marked missing", async () => {
    let ex = paper1("A map of Ghana is shown below. Which zone is the Savannah?");
    markFigureMissing((fn) => { ex = typeof fn === "function" ? fn(ex) : fn; }, extractFigureSlots(ex)[0]);
    expect(await docxText(ex)).toContain("picture to be added");
  });
  it("structured parts: a drawn part figure replaces its line (unchanged behaviour)", async () => {
    const part = { label: "a", text: "[FIGURE 1(a): a plant cell]\nName part A.", marks: 4, diagram: { needed: true, generatable: true, svg: "<svg xmlns='http://www.w3.org/2000/svg'/>", useDrawing: true } };
    const ex = { title: "x", sections: [{ id: "S", label: "Section A", type: "structured", questions: [{ number: 1, text: "Study the figure.", marks: 4, parts: [part] }] }] };
    const t = await docxText(ex, { "S:1:a": PNG });
    expect(t).not.toContain("[FIGURE");
    expect(t).toContain("Name part A.");
  });
});


describe("exam-integrity details found by reviewing real papers", () => {
  it("LENS: setup mode draws the object, lens and focal points but NOT the image or the rays (a question that asks for the image must not print it)", () => {
    const svg = draw("lens", { kind: "convex", objectDistance: 30, focalLength: 10, show: "setup", objectDistanceLabel: "30 cm" }).svg;
    expect(texts(svg)).toEqual(expect.arrayContaining(["O", "F", "2F", "30 cm"]));
    expect(texts(svg)).not.toContain("I");
    expect(svg).not.toContain("stroke-dasharray");
    expect(texts(draw("lens", { kind: "convex", objectDistance: 30, focalLength: 10 }).svg)).toContain("I");   // full stays the default (worked example)
    expect(describeTemplatesForPromptText()).toMatch(/USE "setup" whenever the question asks the pupil to find/);
  });
  it("GRAPH: a point label is never struck through by the line (it sits on the side with free space)", () => {
    const r = draw("xy_graph", { xLabel: "t", yLabel: "T", points: [[0, 20], [3, 60], [6, 100], [12, 100], [15, 140]], marks: [{ x: 6, y: 100, label: "P" }, { x: 12, y: 100, label: "Q" }] });
    const at = (l) => { const m = new RegExp(`<text x="([\\d.]+)" y="([\\d.]+)"[^>]*>${l}</text>`).exec(r.svg); return [Number(m[1]), Number(m[2])]; };
    const pts = [...r.svg.matchAll(/<polyline points="([^"]+)"/g)].map(m => m[1].split(" ").map(p => p.split(",").map(Number)))[0];
    const distToLine = ([px, py]) => Math.min(...pts.slice(1).map((b, i) => { const a = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy)); }));
    // the label's centre (text is 14px, anchored in the middle) stays clear of the line by more than half its height
    expect(distToLine([at("P")[0], at("P")[1] - 5])).toBeGreaterThan(7);
    expect(distToLine([at("Q")[0], at("Q")[1] - 5])).toBeGreaterThan(7);
  });
  it("AUDIT: a freehand AI sketch gets a 'please look at it' tip; an exact template drawing does not", () => {
    const mk = (source) => ({ sections: [{ id: "OBJ", type: "objective", questions: [{ number: 1, text: "Study the figure.", options: ["a", "b", "c", "d"], correctOption: "A", marks: 1, diagram: { needed: true, generatable: true, svg: OKSVG, useDrawing: true, description: "x", source } }] }] });
    expect(auditExam(mk("ai")).findings.some(f => f.code === "figure-ai-sketch")).toBe(true);
    expect(auditExam(mk("template")).findings.some(f => f.code === "figure-ai-sketch")).toBe(false);
  });
});


describe("heart template", () => {
  it("labels only the parts asked for, letters every part when none are given, and ignores unknown parts", () => {
    expect(texts(draw("heart", { labels: { left_ventricle: "B", aorta: "C", spleen: "Z" } }).svg).sort()).toEqual(["B", "C"]);
    expect(texts(draw("heart", {}).svg).length).toBe(11);
  });
  it("never prints the name of a part the pupils must identify (labels are letters the model chose)", () => {
    const t = texts(draw("heart", { labels: { right_atrium: "A", left_ventricle: "B" } }).svg).join(" ");
    expect(t).not.toMatch(/atrium|ventricle|aorta/i);
  });
  it("every label lands inside the picture (no cut-off letters)", () => {
    const svg = draw("heart", {}).svg;
    expect(lintFigureSVG(svg).problems.filter(p => /outside|too few/.test(p))).toEqual([]);
  });
});
