// The figure engine: no question may point at a figure that does not exist, and every figure is drawn by
// an exact template where one fits, or by a freehand drawing that has passed a quality gate.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { referencesFigure, findFigureGaps, impliedFigure, ownFigure, figureRulesBlock, NEEDS_REAL_PICTURE } from "../src/figureContract.js";
import { extractFigureSlots, slotState } from "../src/partFigures.js";
import { renderDiagramTemplate, DIAGRAM_TEMPLATES, describeTemplatesForPrompt } from "../src/diagramRegistry.js";
import { lintFigureSVG, requiredLabels, isSafeGeneratedSVG } from "../src/svgSafety.js";
import { auditExam } from "../src/paperAudit.js";
import { DIAGRAM_GUIDE } from "../functions/_shared/diagramGuide.js";
import { onRequest } from "../functions/api/generate-exam.js";
import { getBeceProfile, beceSections } from "../src/beceStyle.js";

const draw = (id, p) => renderDiagramTemplate(id, p);

/* ───────────────────────── the contract ───────────────────────── */
describe("figure contract: when does a question owe a figure?", () => {
  it.each([
    ["The diagram below shows a set-up used to separate a mixture.", "forward"],
    ["Figure 1 shows a food web. Which organism is a secondary consumer?", "forward"],
    ["In the following figure, ABC is a triangle.", "forward"],
    ["Which part of the apparatus shown below collects the distillate?", "forward"],
    ["Study the circuit diagram above. What is the reading on the ammeter?", "neutral"],
    ["Use the graph to find the speed of the car after 4 s.", "neutral"],
    ["From the map, name the river that flows into Lake Volta.", "neutral"],
  ])("%s", (text, kind) => expect(referencesFigure(text)).toBe(kind));

  it.each([
    "Draw a diagram of a plant cell and label any four parts.",
    "Sketch a graph of y = 2x + 1 for values of x from -2 to 3.",
    "With the aid of a diagram, describe how a pulley works.",
    "Use graph paper to plot the points A(1,2) and B(3,4).",
    "Which of the following is a diagram of a series circuit?",
    "Calculate the area of a rectangle 5 cm by 3 cm.",
  ])("a question that asks the candidate to draw, or never needs a picture, owes none: %s", (text) => expect(referencesFigure(text)).toBeNull());

  it("a [FIGURE] line is not itself a reference (it IS the figure)", () => {
    expect(referencesFigure("[FIGURE 1(a): Figure 1 shows a cell]")).toBeNull();
    expect(ownFigure({ text: "[FIGURE: a cell]\nName part A." })).toBe(true);
  });

  const group = [
    { number: 1, text: "The diagram below shows a set-up.", options: ["a", "b", "c", "d"] },
    { number: 2, text: "[FIGURE: a food web]\nWhich is a producer?", options: ["a", "b", "c", "d"] },
    { number: 3, text: "In the figure above, which is a consumer?", options: ["a", "b", "c", "d"] },
    { number: 4, text: "Name the gas.", options: ["a", "b", "c", "d"] },
  ];
  it("objective: a question that INTRODUCES a figure must carry it; one that merely USES the shared figure is covered", () => {
    expect(findFigureGaps(group, { objective: true }).map(g => g.number)).toEqual([1]);
  });
  it("structured: every question must carry its own", () => {
    expect(findFigureGaps(group, { objective: false }).map(g => g.number)).toEqual([1, 3]);
  });
  it("a reference far from any figure is a gap even for a 'neutral' wording", () => {
    const far = [{ number: 1, text: "[FIGURE: x]\nA?" }, ...Array.from({ length: 8 }, (_, i) => ({ number: i + 2, text: "Plain question." })), { number: 10, text: "In the diagram, which is X?" }];
    expect(findFigureGaps(far, { objective: true }).map(g => g.number)).toEqual([10]);
  });
  it("never throws on junk", () => {
    expect(() => findFigureGaps([null, 5, { parts: [null, { subparts: [null] }] }, {}], { objective: true })).not.toThrow();
    expect(findFigureGaps(null)).toEqual([]);
  });
  it("impliedFigure rebuilds a brief from the question and passes the answer key as context, not in the description", () => {
    const f = impliedFigure({ number: 1, text: "The diagram below shows a set-up for separating salt from water.", options: ["Filtration", "Evaporation", "Distillation", "Chromatography"], correctOption: "B" });
    expect(f.description).toContain("set-up for separating salt from water");
    expect(f.context).toContain("Correct answer: B. Evaporation");
    expect(f.description).not.toContain("Evaporation");
  });
  it("maps and photographs are recognised as things that cannot be faked", () => {
    expect(NEEDS_REAL_PICTURE.test("a map of Ghana showing the vegetation zones")).toBe(true);
    expect(NEEDS_REAL_PICTURE.test("a photograph of a chief")).toBe(true);
    expect(NEEDS_REAL_PICTURE.test("a food chain with four organisms")).toBe(false);
  });
  it("the prompt rule is on when diagrams are allowed and off when the teacher switched them off", () => {
    expect(figureRulesBlock({ allowDiagrams: true }, { type: "objective" })).toContain("[FIGURE: what it shows]");
    expect(figureRulesBlock({ allowDiagrams: true }, { type: "objective" })).toContain("FIRST question");
    expect(figureRulesBlock({ allowDiagrams: false }, { type: "objective" })).toBe("");
  });
});

/* ───────────────────────── slots: nothing is silently skipped ───────────────────────── */
describe("figure slots", () => {
  it("REGRESSION: a question that says 'the diagram below' without a figure line still gets a slot", () => {
    const exam = { sections: [{ id: "OBJ", type: "objective", questions: [
      { number: 1, text: "The diagram below shows a set-up used to separate a mixture.", options: ["a", "b", "c", "d"] },
      { number: 2, text: "Study the circuit diagram above. What is the reading?", options: ["a", "b", "c", "d"] },
    ] }] };
    const slots = extractFigureSlots(exam);
    expect(slots.map(s => s.label)).toEqual(["Q1"]);          // Q2 uses Q1's figure
    expect(slots[0].implied).toBe(true);
    expect(slots[0].description).toMatch(/set-up/);
    expect(slotState(slots[0])).toBe("empty");
  });
  it("once drawn, the implied slot is satisfied and the audit stops warning", () => {
    const q = { number: 1, text: "The graph below shows speed.", options: ["a", "b", "c", "d"], correctOption: "A", marks: 1 };
    const exam = { sections: [{ id: "OBJ", type: "objective", questions: [q] }] };
    expect(auditExam(exam).findings.some(f => f.code === "missing-figure")).toBe(true);
    q.diagram = { needed: true, generatable: true, svg: "<svg xmlns='http://www.w3.org/2000/svg'/>", useDrawing: true };
    expect(auditExam(exam).findings.some(f => f.code === "missing-figure")).toBe(false);
  });
  it("every slot carries the question as context for the drawing", () => {
    const slots = extractFigureSlots({ sections: [{ id: "A", questions: [{ number: 1, text: "[FIGURE: a cell]\nName part A.", options: ["x", "y", "z", "w"], correctOption: "C" }] }] });
    expect(slots[0].context).toContain("Correct answer: C. z");
  });
});

/* ───────────────────────── the science templates ───────────────────────── */
const labelsIn = (svg) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1]);

describe("science templates are registered, safe and listed for the AI", () => {
  const ids = ["xy_graph", "wave", "food_web", "scale_reading", "forces", "apparatus", "cell", "lens"];
  it.each(ids)("%s exists, draws a safe SVG and is in the prompt guide", (id) => {
    const t = DIAGRAM_TEMPLATES.find(x => x.id === id);
    expect(t, id).toBeTruthy();
    const r = draw(id, t.example);
    expect(isSafeGeneratedSVG(r.svg)).toBe(true);
    expect(r.svg).not.toMatch(/NaN|undefined|Infinity/);
    expect(describeTemplatesForPrompt()).toContain(`"${id}"`);
    expect(DIAGRAM_GUIDE).toContain(`"${id}"`);   // the generated server guide is in step with the registry (npm run sync:diagrams)
  });
});

describe("xy_graph", () => {
  it("needs two real points", () => { expect(draw("xy_graph", { points: [[1, 2]] })).toBeNull(); expect(draw("xy_graph", { points: "junk" })).toBeNull(); });
  it("prints axis labels with units, lettered marks, and does not let the top point touch the edge", () => {
    const r = draw("xy_graph", { xLabel: "Time (s)", yLabel: "Velocity (m/s)", points: [[0, 0], [10, 20], [30, 20], [40, 0]], marks: [{ x: 10, y: 20, label: "P" }] });
    expect(labelsIn(r.svg)).toEqual(expect.arrayContaining(["Time (s)", "Velocity (m/s)", "P"]));
    expect(r.params.yMax).toBeGreaterThan(20);
  });
  it("shading draws the area under the line", () => {
    expect(draw("xy_graph", { points: [[0, 0], [5, 5]], shade: true }).svg).toContain('fill="#e4e4e4"');
  });
});

describe("wave", () => {
  it("shows the wavelength and amplitude labels and the lettered points", () => {
    const l = labelsIn(draw("wave", { cycles: 2, wavelengthLabel: "A", amplitudeLabel: "B", points: ["P", "Q", "R"] }).svg);
    expect(l).toEqual(expect.arrayContaining(["A", "B", "P", "Q", "R"]));
  });
  it("a blank label is not drawn, and cycles and letters are clamped", () => {
    const r = draw("wave", { cycles: 99, wavelengthLabel: "", amplitudeLabel: "", points: Array.from({ length: 20 }, (_, i) => `L${i}`) });
    expect(r.params.cycles).toBe(4); expect(r.params.points.length).toBe(16);
  });
});

describe("food_web", () => {
  it("draws every organism once and an arrow head per feeding link", () => {
    const r = draw("food_web", { edges: ["Grass > Grasshopper > Frog > Snake", "Grass > Rabbit > Snake", "Rabbit > Hawk", "Snake > Hawk"] });
    ["Grass", "Grasshopper", "Frog", "Snake", "Rabbit", "Hawk"].forEach(n => expect(labelsIn(r.svg).filter(x => x === n).length).toBe(1));
    expect(r.params.edges.length).toBe(7);
    expect((r.svg.match(/<polygon/g) || []).length).toBe(7);
  });
  it("a feeding cycle cannot be a food web, and junk is refused", () => {
    expect(draw("food_web", { edges: ["A > B", "B > A"] })).toBeNull();
    expect(draw("food_web", { edges: [] })).toBeNull();
  });
  it("a long link is routed through lane slots, so no arrow passes straight through another box", () => {
    const r = draw("food_web", { edges: ["A > B > C > D", "A > D"] });
    const boxes = [...r.svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="6"/g)].map(m => m.slice(1).map(Number));
    const segs = [...r.svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g)].map(m => m.slice(1).map(Number));
    const hits = (s, [x, y, w, h]) => { for (let t = 0.05; t < 0.95; t += 0.05) { const px = s[0] + (s[2] - s[0]) * t, py = s[1] + (s[3] - s[1]) * t; if (px > x + 1 && px < x + w - 1 && py > y + 1 && py < y + h - 1) return true; } return false; };
    segs.forEach(s => boxes.forEach(b => expect(hits(s, b)).toBe(false)));
  });
});

describe("scale_reading", () => {
  it("draws the level but does not print the answer unless asked", () => {
    const hidden = draw("scale_reading", { kind: "measuring_cylinder", value: 63 });
    expect(labelsIn(hidden.svg)).not.toContain("63");
    expect(labelsIn(draw("scale_reading", { kind: "measuring_cylinder", value: 63, showValue: true }).svg).some(t => t.startsWith("63"))).toBe(true);
  });
  it("a reading outside the scale is clamped to it, and a bad scale falls back to a sensible one", () => {
    expect(draw("scale_reading", { kind: "thermometer", value: 9999 }).params.value).toBe(110);
    const bad = draw("scale_reading", { kind: "ruler", min: 10, max: 5 });
    expect(bad.params.max).toBeGreaterThan(bad.params.min);
  });
  it("all three instruments draw", () => ["measuring_cylinder", "thermometer", "ruler"].forEach(kind => expect(draw("scale_reading", { kind })).not.toBeNull()));
});

describe("forces", () => {
  it("one arrow head per force, labelled; no forces means no figure", () => {
    const r = draw("forces", { forces: [{ dir: "up", label: "R" }, { dir: "down", label: "W" }, { dir: "right", label: "P" }] });
    expect(labelsIn(r.svg)).toEqual(expect.arrayContaining(["R", "W", "P"]));
    expect((r.svg.match(/<polygon/g) || []).length).toBe(3);
    expect(draw("forces", { forces: [{ dir: "sideways" }] })).toBeNull();
  });
});

describe("apparatus and cells: every part the question names can be labelled with a letter", () => {
  it.each(["filtration", "distillation", "gas_collection", "evaporation"])("%s: with no labels given every part gets a letter, never an unlabelled figure", (kind) => {
    const r = draw("apparatus", { kind });
    expect(labelsIn(r.svg).sort()).toEqual(expect.arrayContaining(["A", "B", "C"]));
  });
  it("only the requested parts are labelled, and unknown parts are ignored", () => {
    const r = draw("apparatus", { kind: "filtration", labels: { funnel: "P", filtrate: "Q", wheel: "Z" } });
    expect(labelsIn(r.svg).sort()).toEqual(["P", "Q"]);
  });
  it.each(["plant_cell", "animal_cell"])("%s keeps its labels inside the picture", (kind) => {
    const r = draw("cell", { kind, labels: { nucleus: "X", cell_membrane: "Y" } });
    expect(labelsIn(r.svg).sort()).toEqual(["X", "Y"]);
    expect(lintFigureSVG(r.svg).problems.filter(p => /outside/.test(p))).toEqual([]);
  });
  it("a hostile label cannot inject markup", () => {
    const r = draw("apparatus", { kind: "filtration", labels: { funnel: "<script>alert(1)</script>" } });
    expect(r.svg).not.toContain("<script");
    expect(isSafeGeneratedSVG(r.svg)).toBe(true);
  });
});

describe("lens ray diagram", () => {
  it("rejects a lens with no focal length", () => { expect(draw("lens", { focalLength: 0, objectDistance: 10 })).toBeNull(); });
  it("a real image (u > f) is drawn inverted; a virtual one (u < f) with dashed construction rays", () => {
    const real = draw("lens", { kind: "convex", objectDistance: 30, focalLength: 10 });
    expect(labelsIn(real.svg)).toContain("I");
    expect(real.svg).not.toContain("stroke-dasharray");
    const virtual = draw("lens", { kind: "convex", objectDistance: 6, focalLength: 10 });
    expect(labelsIn(virtual.svg)).toContain("I");
    expect(virtual.svg).toContain("stroke-dasharray");
  });
  it("an object at the focal point forms NO image: the rays leave parallel and nothing is labelled I", () => {
    expect(labelsIn(draw("lens", { kind: "convex", objectDistance: 10, focalLength: 10 }).svg)).not.toContain("I");
  });
  it("a concave lens always gives a virtual image", () => {
    const r = draw("lens", { kind: "concave", objectDistance: 25, focalLength: 10 });
    expect(labelsIn(r.svg)).toContain("I"); expect(r.svg).toContain("stroke-dasharray");
  });
  it("every ray stays on the page", () => {
    const r = draw("lens", { kind: "concave", objectDistance: 25, focalLength: 10 });
    [...r.svg.matchAll(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"/g)].forEach(m => m.slice(1).map(Number).forEach((v, i) => expect(v).toBeGreaterThan(-1) && expect(v).toBeLessThan(i % 2 ? 331 : 561)));
  });
});

/* ───────────────────────── the quality gate for freehand drawings ───────────────────────── */
const wrap = (inner) => `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 260'>${inner}</svg>`;
const SHAPES = "<rect x='20' y='20' width='60' height='60' fill='none' stroke='#111'/><circle cx='200' cy='130' r='40' fill='none' stroke='#111'/><line x1='100' y1='100' x2='160' y2='120' stroke='#111'/><polygon points='300,200 340,200 320,170' fill='none' stroke='#111'/>";
describe("lintFigureSVG", () => {
  it("passes a tidy drawing", () => {
    expect(lintFigureSVG(wrap(SHAPES + "<text x='30' y='100' font-size='14'>A</text><text x='300' y='40' font-size='14'>B</text>"), { labels: ["A", "B"] })).toEqual({ ok: true, problems: [] });
  });
  it("catches overlapping labels", () => {
    const r = lintFigureSVG(wrap(SHAPES + "<text x='50' y='50' font-size='14'>A</text><text x='52' y='50' font-size='14'>B</text>"));
    expect(r.ok).toBe(false); expect(r.problems[0]).toMatch(/overlap/);
  });
  it("catches a label that is cut off by the edge", () => {
    expect(lintFigureSVG(wrap(SHAPES + "<text x='395' y='50' font-size='14'>Funnel</text>")).problems.join()).toMatch(/outside the drawing area/);
  });
  it("catches a missing label letter, an empty drawing and shapes off the page", () => {
    expect(lintFigureSVG(wrap(SHAPES + "<text x='30' y='100' font-size='14'>A</text>"), { labels: ["A", "B"] }).problems.join()).toMatch(/B are missing|letter\(s\) B/);
    expect(lintFigureSVG(wrap("<text x='20' y='20'>hello</text>")).problems.join()).toMatch(/too few shapes/);
    expect(lintFigureSVG(wrap(SHAPES + "<circle cx='900' cy='130' r='40'/>")).problems.join()).toMatch(/outside the page/);
  });
  it("rejects anything the security allowlist rejects", () => {
    expect(lintFigureSVG("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>").ok).toBe(false);
  });
  it("accepts arrowheads built from <marker> (the old prompt forbade them, so ray and force figures never had arrows)", () => {
    const svg = wrap("<defs><marker id='a' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='7' markerHeight='7' orient='auto'><path d='M0,0 L10,5 L0,10 z' fill='#111'/></marker></defs>" + SHAPES + "<line x1='10' y1='200' x2='90' y2='200' stroke='#111' marker-end='url(#a)'/>");
    expect(isSafeGeneratedSVG(svg)).toBe(true);
    expect(lintFigureSVG(svg).ok).toBe(true);
  });
  it("requiredLabels reads the letters a description promises", () => {
    expect(requiredLabels("a plant cell with parts labelled A, B and C")).toEqual(["A", "B", "C"]);
    expect(requiredLabels("a flower, structures A to D")).toEqual(["A", "B", "C", "D"]);
    expect(requiredLabels("a food chain with four organisms")).toEqual([]);
  });
});

/* ───────────────────────── the server engine ───────────────────────── */
const ENV = { SUPABASE_URL: "http://sb.test", SUPABASE_SERVICE_KEY: "k", JWT_SECRET: "secret", GEMINI_API_KEY: "g", ALLOWED_ORIGIN: "*", ANSWER_CHECK: "off" };
const b64u = (s) => Buffer.from(s).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
async function token() {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), p = b64u(JSON.stringify({ sub: "user-1", exp: Math.floor(Date.now() / 1000) + 3600 }));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(ENV.JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${h}.${p}`))).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${h}.${p}.${sig}`;
}
let aiCalls;
/** answer(system, user, n) -> the text the mock model replies with */
const mockAI = (answer) => {
  aiCalls = [];
  globalThis.fetch = vi.fn(async (url, init) => {
    const u = String(url);
    if (u.startsWith("http://sb.test")) {
      if (u.includes("/rpc/decrement_coins")) return new Response("49", { status: 200 });
      if (u.includes("/coins?")) return new Response(JSON.stringify([{ balance: 50 }]), { status: 200 });
      return new Response("[]", { status: 200 });
    }
    const body = JSON.parse(init.body);
    const system = body.system_instruction.parts[0].text, user = body.contents.map(c => c.parts.map(p => p.text).join("")).join("\n");
    aiCalls.push({ system, user });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: answer(system, user, aiCalls.length) }] }, finishReason: "STOP" }] }), { status: 200 });
  });
};
const post = async (body) => {
  const res = await onRequest({ request: new Request("https://x.test/api/generate-exam", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}` }, body: JSON.stringify(body) }), env: ENV });
  return { status: res.status, res };
};
afterEach(() => vi.restoreAllMocks());

describe("server: draw-figure engine", () => {
  it("TEMPLATE FIRST: a food chain is drawn by the exact template, not freehand", async () => {
    mockAI((sys) => (/decide how to draw/.test(sys) ? JSON.stringify({ template: "food_web", params: { edges: ["Grass > Grasshopper > Frog > Snake"] } }) : "NOT USED"));
    const { status, res } = await post({ mode: "draw-figure", description: "a food chain: grass, grasshopper, frog, snake", subject: "Integrated Science" });
    const data = await res.json();
    expect(status).toBe(200);
    expect(data.source).toBe("template"); expect(data.template).toBe("food_web");
    expect(isSafeGeneratedSVG(data.svg)).toBe(true);
    expect(aiCalls.length).toBe(1);
  });
  it("the question and its answer key are given to the model as context", async () => {
    mockAI(() => JSON.stringify({ template: "wave", params: { cycles: 2 } }));
    await post({ mode: "draw-figure", description: "a wave", context: "Question: Which letter is the wavelength?\nCorrect answer: B. B" });
    expect(aiCalls[0].user).toContain("Correct answer: B. B");
  });
  it("a template reply that cannot be drawn is sent back once to be fixed", async () => {
    mockAI((sys, user, n) => JSON.stringify(n === 1 ? { template: "xy_graph", params: { points: [] } } : { template: "xy_graph", params: { points: [[0, 0], [5, 10]], xLabel: "t (s)", yLabel: "v (m/s)" } }));
    const { res } = await post({ mode: "draw-figure", description: "a velocity-time graph" });
    const data = await res.json();
    expect(data.source).toBe("template");
    expect(aiCalls[1].user).toContain("could not be drawn");
  });
  it("FREEHAND FALLBACK: a drawing with overlapping labels is sent back with the exact fault, and the fixed one is kept", async () => {
    const bad = wrap(SHAPES + "<text x='50' y='50' font-size='14'>A</text><text x='52' y='50' font-size='14'>B</text>");
    const good = wrap(SHAPES + "<text x='30' y='110' font-size='14'>A</text><text x='300' y='40' font-size='14'>B</text>");
    mockAI((sys, user, n) => (/decide how to draw/.test(sys) ? JSON.stringify({ template: null }) : JSON.stringify({ svg: /overlap/.test(user) ? good : bad })));
    const { res } = await post({ mode: "draw-figure", description: "a flower with parts labelled A and B" });
    const data = await res.json();
    expect(data.source).toBe("ai"); expect(data.unverified).toBeUndefined();
    expect(data.svg).toBe(good);
    expect(aiCalls.at(-1).user).toMatch(/labels "A" and "B" overlap/);
  });
  it("a drawing that stays imperfect is still returned, but flagged so the teacher is told to check it", async () => {
    const bad = wrap(SHAPES + "<text x='50' y='50' font-size='14'>A</text><text x='52' y='50' font-size='14'>B</text>");
    mockAI((sys) => (/decide how to draw/.test(sys) ? JSON.stringify({ template: null }) : JSON.stringify({ svg: bad })));
    const data = await (await post({ mode: "draw-figure", description: "a flower" })).res.json();
    expect(data.unverified).toBe(true); expect(data.svg).toBe(bad);
  });
  it("HONEST REFUSAL: a map is never faked, and the model is not even called", async () => {
    mockAI(() => "{}");
    const { status, res } = await post({ mode: "draw-figure", description: "a map of Ghana showing the vegetation zones" });
    expect(status).toBe(422);
    expect((await res.json()).reason).toBe("needs_picture");
    expect(aiCalls.length).toBe(0);
  });
  it("the freehand prompt now allows arrowheads (markers) and demands leader lines and clear label space", async () => {
    mockAI((sys) => (/decide how to draw/.test(sys) ? JSON.stringify({ template: null }) : JSON.stringify({ svg: wrap(SHAPES) })));
    await post({ mode: "draw-figure", description: "forces on a ball" });
    const freehand = aiCalls.find(c => /draw ONE black-and-white/.test(c.system));
    expect(freehand.system).toMatch(/marker/); expect(freehand.system).toMatch(/leader line/);
  });
});

/* ───────────────────────── the section gate ───────────────────────── */
describe("server: a section that refers to a missing figure is sent back with the question numbers", () => {
  const generate = async () => {
    const profile = getBeceProfile("Science");
    const sections = beceSections(profile).filter(s => s.id === "OBJ").map(s => ({ ...s, questionCount: 2 }));
    const { res } = await post({ subject: "Science", className: "Basic 9", examStyle: "bece", tier: "premium", includeMarkingScheme: true, schoolName: "T", term: "Term 3", examType: "Mock Exam", topics: ["Mixtures"], difficulty: "Moderate", languageStyle: "Balanced", cognitiveLevels: ["Recall"], allowDiagrams: true, sections });
    const events = (await res.text()).split("\n").filter(Boolean).map(l => JSON.parse(l));
    return { done: events.find(e => e.type === "done"), error: events.find(e => e.type === "error") };
  };
  const reply = (prompt, text) => {
    const count = Number(/EXACTLY (\d+) question/.exec(prompt)[1]), start = Number(/start at (\d+)/.exec(prompt)?.[1] || 1);
    return JSON.stringify({ title: "T", instructions: [], section: { questions: Array.from({ length: count }, (_, i) => ({ number: start + i, text: text(i), marks: 1, options: ["one", "two", "three", "four"], correctOption: "B", markingGuide: "" })) } });
  };
  it("attempt 1 forgets the figure; attempt 2 is told which questions and writes it", async () => {
    mockAI((sys, _u, n) => reply(sys, (i) => (n === 1 ? `Q${i}: The diagram below shows a set-up used to separate sand from water. Which method is shown?` : `[FIGURE: a funnel with filter paper over a beaker, funnel A]\nQ${i}: The set-up shown above is used to separate sand from water. Which method is it?`)));
    const r = await generate();
    expect(r.error).toBeUndefined();
    expect(aiCalls.length).toBe(2);
    expect(aiCalls[1].system).toContain("PREVIOUS ANSWER WAS REJECTED");
    expect(aiCalls[1].system).toMatch(/Questions? 1, 2 refers? to a figure|Question 1/);
    expect(r.done.examData.sections[0].questions[0].text).toContain("[FIGURE:");
  });
  it("the BECE objective prompt now carries the figure rule (it had none)", async () => {
    mockAI((sys) => reply(sys, (i) => `[FIGURE: x]\nQ${i}`));
    await generate();
    expect(aiCalls[0].system).toContain("FIGURES (mandatory)");
    expect(aiCalls[0].system).toMatch(/SIX to EIGHT of the questions on a figure/);
  });
  it("on the LAST attempt the paper is accepted (the teacher already paid) and the browser draws what is missing", async () => {
    mockAI((sys) => reply(sys, (i) => `Q${i}: The diagram below shows a set-up. Which method is shown?`));
    const r = await generate();
    expect(r.error).toBeUndefined();
    expect(aiCalls.length).toBe(3);
    const slots = extractFigureSlots(r.done.examData);
    expect(slots.length).toBe(2);               // both questions get a drawing slot from their own wording
    expect(slots.every(s => s.implied)).toBe(true);
  });
  it("with diagrams switched off the rule and the gate are both off", async () => {
    mockAI((sys) => reply(sys, (i) => `Q${i}: The diagram below shows a set-up.`));
    const profile = getBeceProfile("Science");
    const sections = beceSections(profile).filter(s => s.id === "OBJ").map(s => ({ ...s, questionCount: 2 }));
    const { res } = await post({ subject: "Science", className: "Basic 9", examStyle: "bece", tier: "premium", includeMarkingScheme: true, schoolName: "T", term: "Term 3", examType: "Mock Exam", topics: ["Mixtures"], difficulty: "Moderate", languageStyle: "Balanced", cognitiveLevels: ["Recall"], allowDiagrams: false, sections });
    await res.text();
    expect(aiCalls.length).toBe(1);
    expect(aiCalls[0].system).not.toContain("FIGURES (mandatory)");
  });
});

describe("shared files stay in step", () => {
  beforeEach(() => {});
  it("the server copies of the figure engine are byte-identical to src/", async () => {
    const fs = await import("fs");
    for (const f of ["svgSafety.js", "figureContract.js", "diagramRegistry.js", "diagramTemplates.js", "diagramTemplatesGeometry.js", "diagramTemplatesMisc.js", "diagramTemplatesScience.js"]) {
      expect(fs.readFileSync(`functions/_shared/${f}`, "utf8"), f).toBe(fs.readFileSync(`src/${f}`, "utf8"));
    }
  });
});
