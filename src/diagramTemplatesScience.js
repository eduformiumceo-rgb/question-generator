/**
 * Science diagram templates: graphs with units, waves, food webs, scale readings, force diagrams,
 * laboratory apparatus, cells and lens ray diagrams. See diagramTemplates.js for the contract.
 *
 * Why these exist: BECE and WASSCE science papers lean on figures that a model cannot reliably
 * hand-draw (labels collide, proportions drift, arrowheads are missing). Everything here is drawn
 * by code, so the geometry is exact and every label sits where it should. The AI only chooses a
 * template and supplies names, numbers and label letters.
 */
import { num, str, niceScale, fmt, _internals as u } from "./diagramTemplates.js";
const { text, line, circle, path, poly, arrowHead, svgWrap, r2, bool, pick, isObj, linesField, INK } = u;

/** A label with a white outline so it stays readable over lines. Two stacked texts (not paint-order) so every renderer, Word export included, agrees. */
const haloText = (x, y, s, o = {}) => {
  const t = text(x, y, s, o);
  return t ? t.replace(`fill="${INK}"`, 'fill="#fff" stroke="#fff" stroke-width="4" stroke-linejoin="round"') + t : "";
};
const GREY = "#d9d9d9", MID = "#9a9a9a", DARK = "#555";
const rrect = (x, y, w, h, rx, o = {}) => {
  const { fill = "none", stroke = INK, sw = 1.5, dash = "" } = o;
  return `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
};
const ellipse = (cx, cy, rx, ry, o = {}) => {
  const { fill = "none", stroke = INK, sw = 1.5, dash = "" } = o;
  return `<ellipse cx="${r2(cx)}" cy="${r2(cy)}" rx="${r2(rx)}" ry="${r2(ry)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
};
/** A straight arrow from (x1,y1) to (x2,y2) with a head at the end (and at the start when `both`). */
const arrow = (x1, y1, x2, y2, o = {}) => {
  const { w = 1.8, head = 9, both = false, dash = "" } = o;
  const a = Math.atan2(y2 - y1, x2 - x1);
  return line(x1 + (both ? Math.cos(a) * head * 0.8 : 0), y1 + (both ? Math.sin(a) * head * 0.8 : 0), x2 - Math.cos(a) * head * 0.8, y2 - Math.sin(a) * head * 0.8, { w, dash })
    + arrowHead(x2, y2, a, head) + (both ? arrowHead(x1, y1, a + Math.PI, head) : "");
};
/** A label joined to a part by a thin leader line that ends in a dot on the part. */
const callout = (ax, ay, lx, ly, label, anchor = "start") => {
  if (label === "" || label == null) return "";
  const gap = anchor === "start" ? -3 : anchor === "end" ? 3 : 0;
  return line(ax, ay, lx + gap, ly, { w: 1 }) + circle(ax, ay, 1.9, { fill: INK, sw: 0.5 }) + text(lx, ly, label, { size: 14, anchor, bold: true });
};
const strMap = (v, keys, maxLen = 12) => {
  const o = {};
  if (isObj(v)) keys.forEach(k => { if (v[k] !== undefined && v[k] !== null && String(v[k]).trim() !== "") o[k] = str(v[k], maxLen); });
  return o;
};
/** Form support for "part: label" lines. */
const mapField = (key, label, help) => linesField(key, label, help,
  (t) => Object.fromEntries(String(t || "").split(/\r?\n/).map(l => l.split(":")).filter(a => a.length >= 2).map(a => [a[0].trim().toLowerCase().replace(/[\s-]+/g, "_"), a.slice(1).join(":").trim()])),
  (v) => Object.entries(v || {}).map(([k, x]) => `${k}: ${x}`).join("\n"));
const LETTERS = "ABCDEFGHIJKL";

/* ═══════════════════════════════════════════════════════════════════
   XY GRAPH  (velocity-time, distance-time, heating curve, Hooke's law, solubility...)
   ═══════════════════════════════════════════════════════════════════ */
const toPoint = (p) => {
  if (Array.isArray(p)) return { x: num(p[0], NaN), y: num(p[1], NaN) };
  if (isObj(p)) return { x: num(p.x, NaN), y: num(p.y, NaN) };
  if (typeof p === "string") { const [a, b] = p.split(","); return { x: num(a, NaN), y: num(b, NaN) }; }
  return { x: NaN, y: NaN };
};
const parsePts = (t) => String(t || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 24).map(l => toPoint(l));
const fmtPts = (v) => (v || []).map(p => `${p.x}, ${p.y}`).join("\n");

export const xyGraph = {
  id: "xy_graph",
  promptNote: "points are [x, y] pairs in order; put units in the axis labels, e.g. \"Time (s)\"; marks are lettered points the pupils must read; never print a value the pupils are asked to find.",
  label: "Graph with numeric axes (units)",
  subjects: "Science and Mathematics (velocity-time, distance-time, heating and cooling curves, Hooke's law, solubility, Ohm's law)",
  fields: [
    { key: "title", label: "Title (optional)", type: "text" },
    { key: "xLabel", label: "x-axis label", type: "text", help: "e.g. Time (s)" },
    { key: "yLabel", label: "y-axis label", type: "text", help: "e.g. Velocity (m/s)" },
    linesField("points", "Points of the line", "one per line: x, y   (drawn in this order and joined)", parsePts, fmtPts),
    { key: "style", label: "Draw as", type: "select", options: ["line", "dots", "both"] },
    { key: "shade", label: "Shade the area under the line", type: "bool" },
    { key: "showGrid", label: "Show grid", type: "bool" },
    { key: "xMax", label: "Largest x (optional)", type: "number" },
    { key: "yMax", label: "Largest y (optional)", type: "number" },
    linesField("marks", "Labelled points", "one per line: x, y, label   e.g.  4, 12, P", (t) => String(t || "").split(/\r?\n/).map(l => l.split(",").map(s => s.trim())).filter(a => a.length >= 3).slice(0, 8).map(a => ({ x: num(a[0], NaN), y: num(a[1], NaN), label: str(a[2], 4) })), (v) => (v || []).map(m => `${m.x}, ${m.y}, ${m.label}`).join("\n")),
  ],
  defaults: { title: "", xLabel: "Time (s)", yLabel: "Velocity (m/s)", points: [{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 30, y: 20 }, { x: 40, y: 0 }], style: "line", shade: false, showGrid: true, xMax: null, yMax: null, marks: [] },
  example: { title: "", xLabel: "Time (s)", yLabel: "Velocity (m/s)", points: [[0, 0], [10, 20], [30, 20], [40, 0]], style: "line", shade: true, showGrid: true, marks: [{ x: 10, y: 20, label: "P" }, { x: 30, y: 20, label: "Q" }] },
  normalize(p) {
    const pts = (Array.isArray(p.points) ? p.points : typeof p.points === "string" ? parsePts(p.points) : []).slice(0, 24).map(toPoint).filter(q => Number.isFinite(q.x) && Number.isFinite(q.y));
    if (pts.length < 2) return null;
    const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
    const sx = niceScale(Math.min(0, ...xs), Math.max(...xs, 1e-9), 6), sy = niceScale(Math.min(0, ...ys), Math.max(...ys, 1e-9), 6);
    if (sy.max - Math.max(...ys) < sy.step * 0.05) sy.max += sy.step;     // keep the highest point (and its label) off the top edge
    const xMax = Number.isFinite(Number(p.xMax)) && p.xMax !== null && p.xMax !== "" && Number(p.xMax) > sx.min ? Number(p.xMax) : sx.max;
    const yMax = Number.isFinite(Number(p.yMax)) && p.yMax !== null && p.yMax !== "" && Number(p.yMax) > sy.min ? Number(p.yMax) : sy.max;
    const marks = (Array.isArray(p.marks) ? p.marks : []).slice(0, 8).filter(isObj).map(m => ({ x: num(m.x, NaN), y: num(m.y, NaN), label: str(m.label, 4) })).filter(m => Number.isFinite(m.x) && Number.isFinite(m.y) && m.label);
    return { title: str(p.title, 60), xLabel: str(p.xLabel, 40), yLabel: str(p.yLabel, 40), points: pts, style: pick(p.style, ["line", "dots", "both"], "line"), shade: bool(p.shade), showGrid: bool(p.showGrid, true), xMax, yMax, xMin: sx.min, yMin: sy.min, xStep: sx.step, yStep: sy.step, marks };
  },
  render(p) {
    const padL = 62, padR = 24, padT = p.title ? 38 : 20, padB = 54, PW = 340, PH = 230;
    const W = padL + PW + padR, H = padT + PH + padB;
    const X = (x) => padL + ((x - p.xMin) / (p.xMax - p.xMin)) * PW, Y = (y) => padT + PH - ((y - p.yMin) / (p.yMax - p.yMin)) * PH;
    let o = "";
    if (p.title) o += text(padL + PW / 2, 16, p.title, { size: 14, bold: true });
    const xt = [], yt = [];
    for (let x = p.xMin; x <= p.xMax + 1e-9; x += p.xStep) xt.push(x);
    for (let y = p.yMin; y <= p.yMax + 1e-9; y += p.yStep) yt.push(y);
    if (p.showGrid) { xt.forEach(x => { o += line(X(x), Y(p.yMin), X(x), Y(p.yMax), { w: 0.5, color: "#cfcfcf" }); }); yt.forEach(y => { o += line(X(p.xMin), Y(y), X(p.xMax), Y(y), { w: 0.5, color: "#cfcfcf" }); }); }
    o += line(X(p.xMin), Y(p.yMin), X(p.xMax), Y(p.yMin), { w: 1.8 }) + line(X(p.xMin), Y(p.yMin), X(p.xMin), Y(p.yMax), { w: 1.8 });
    xt.forEach(x => { o += line(X(x), Y(p.yMin), X(x), Y(p.yMin) + 4, { w: 1.2 }) + text(X(x), Y(p.yMin) + 15, fmt(x), { size: 11 }); });
    yt.forEach(y => { o += line(X(p.xMin) - 4, Y(y), X(p.xMin), Y(y), { w: 1.2 }) + text(X(p.xMin) - 8, Y(y), fmt(y), { size: 11, anchor: "end" }); });
    o += text(padL + PW / 2, H - 12, p.xLabel, { size: 13 }) + text(15, padT + PH / 2, p.yLabel, { size: 13, rotate: -90 });
    const clampY = (y) => Math.min(p.yMax, Math.max(p.yMin, y)), clampX = (x) => Math.min(p.xMax, Math.max(p.xMin, x));
    const P = p.points.map(q => [X(clampX(q.x)), Y(clampY(q.y))]);
    if (p.shade) o += poly([[P[0][0], Y(p.yMin)], ...P, [P[P.length - 1][0], Y(p.yMin)]], { fill: "#e4e4e4", stroke: "none", close: true });
    if (p.style !== "dots") o += poly(P, { sw: 2.2 });
    if (p.style !== "line") P.forEach(q => { o += circle(q[0], q[1], 3.2, { fill: INK, sw: 0.5 }); });
    p.marks.forEach(m => {
      const x = X(clampX(m.x)), y = Y(clampY(m.y));
      // The label goes on the side with free space: away from the line(s) that meet at this point (never struck through by them).
      let k = 0, best = Infinity;
      P.forEach((q, i) => { const d = (q[0] - x) ** 2 + (q[1] - y) ** 2; if (d < best) { best = d; k = i; } });
      const unit = (a) => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
      const prev = P[k - 1] ? unit([P[k - 1][0] - x, P[k - 1][1] - y]) : [0, 0], next = P[k + 1] ? unit([P[k + 1][0] - x, P[k + 1][1] - y]) : [0, 0];
      let ax = -(prev[0] + next[0]), ay = -(prev[1] + next[1]);
      if (Math.hypot(ax, ay) < 0.25) { ax = 0; ay = -1; }            // a straight run: put it above
      const l = Math.hypot(ax, ay); ax /= l; ay /= l;
      o += circle(x, y, 3.6, { fill: "#fff", sw: 1.6 }) + haloText(x + ax * 14, y + ay * 14 + 4, m.label, { size: 14, bold: true });
    });
    return svgWrap(W, H, o);
  },
};

/* ═══════════════════════════════════════════════════════════════════
   WAVE
   ═══════════════════════════════════════════════════════════════════ */
export const wave = {
  id: "wave",
  promptNote: "points are single letters placed on crests and troughs; wavelengthLabel and amplitudeLabel may be letters (A, B) when the pupils must pick the right distance.",
  label: "Transverse wave",
  subjects: "Science / Physics (wavelength, amplitude, crest, trough, frequency)",
  fields: [
    { key: "cycles", label: "Number of complete waves (1 to 4)", type: "number" },
    { key: "wavelengthLabel", label: "Wavelength label (blank = not shown)", type: "text", help: "e.g. λ, 4 m, or a letter such as A" },
    { key: "amplitudeLabel", label: "Amplitude label (blank = not shown)", type: "text", help: "e.g. a, 3 cm, or a letter such as B" },
    { key: "points", label: "Letters on the wave", type: "list", help: "e.g. P, Q, R, S  (placed along the wave from left to right)" },
    { key: "xLabel", label: "Horizontal axis", type: "text", help: "e.g. Distance (m) or Time (s)" },
    { key: "yLabel", label: "Vertical axis", type: "text", help: "e.g. Displacement (cm)" },
  ],
  defaults: { cycles: 2, wavelengthLabel: "λ", amplitudeLabel: "a", points: [], xLabel: "Distance", yLabel: "Displacement" },
  example: { cycles: 2, wavelengthLabel: "A", amplitudeLabel: "B", points: ["P", "Q", "R"], xLabel: "Distance (m)", yLabel: "Displacement (cm)" },
  normalize(p) {
    const cycles = Math.round(num(p.cycles, 2, 1, 4));
    const pts = (Array.isArray(p.points) ? p.points : typeof p.points === "string" ? p.points.split(",") : []).slice(0, 4 * cycles).map(x => str(x, 3)).filter(Boolean);
    return { cycles, wavelengthLabel: str(p.wavelengthLabel, 10), amplitudeLabel: str(p.amplitudeLabel, 10), points: pts, xLabel: str(p.xLabel, 30), yLabel: str(p.yLabel, 30) };
  },
  render(p) {
    const W = 560, H = 270, x0 = 62, len = 370, cy = 135, A = 62, lam = len / p.cycles;
    const wy = (x) => cy - A * Math.sin(((x - x0) / lam) * 2 * Math.PI);
    let o = line(x0, 30, x0, 240, { w: 1.8 }) + arrowHead(x0, 24, -Math.PI / 2, 9)
      + line(x0 - 4, cy, x0 + len + 26, cy, { w: 1.8 }) + arrowHead(x0 + len + 34, cy, 0, 9)
      + text(x0 + len + 44, cy, p.xLabel, { size: 12, anchor: "start" }) + text(16, cy, p.yLabel, { size: 12, rotate: -90 });
    const pts = []; for (let x = x0; x <= x0 + len + 0.01; x += 2) pts.push([x, wy(x)]);
    o += poly(pts, { sw: 2.4 });
    const cx = x0 + lam / 4 + (p.cycles >= 2 ? lam : 0);                  // the crest the markers hang from
    if (p.wavelengthLabel) {
      const xa = x0 + lam / 4, xb = xa + lam, ym = cy - A - 22;
      o += line(xa, cy - A - 3, xa, ym - 6, { w: 1, dash: "3 3" }) + line(xb, cy - A - 3, xb, ym - 6, { w: 1, dash: "3 3" })
        + arrow(xa, ym, xb, ym, { both: true, w: 1.5, head: 8 }) + text((xa + xb) / 2, ym - 11, p.wavelengthLabel, { size: 14, bold: true });
    }
    if (p.amplitudeLabel) {
      o += line(cx, cy - A, cx + 42, cy - A, { w: 1, dash: "3 3" }) + arrow(cx + 32, cy, cx + 32, cy - A, { both: true, w: 1.5, head: 8 }) + text(cx + 40, cy - A / 2, p.amplitudeLabel, { size: 14, bold: true, anchor: "start" });
    }
    // letters sit on crests and troughs in turn (never on the axis crossings, where they would collide with the curve)
    p.points.forEach((lab, i) => {
      const q = i % (4 * p.cycles), x = x0 + lam / 4 + q * (lam / 2), crest = q % 2 === 0;
      const y = crest ? cy - A : cy + A;
      o += circle(x, y, 3.4, { fill: INK, sw: 0.5 }) + text(x + 9, y + (crest ? -11 : 14), lab, { size: 14, bold: true, anchor: "start" });
    });
    return svgWrap(W, H, o);
  },
};

/* ═══════════════════════════════════════════════════════════════════
   FOOD WEB / FOOD CHAIN
   ═══════════════════════════════════════════════════════════════════ */
const parseEdges = (v) => {
  const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split(/\r?\n/) : [];
  const edges = [];
  arr.forEach(item => {
    const chain = (Array.isArray(item) ? item : String(item ?? "").split(/\s*(?:->|=>|→|>)\s*/)).map(s => str(s, 14)).filter(Boolean);
    for (let i = 0; i + 1 < chain.length; i++) edges.push([chain[i], chain[i + 1]]);
  });
  return edges;
};
export const foodWeb = {
  id: "food_web",
  promptNote: "edges are chains written \"A > B > C\"; arrows point from the food to the eater; use the organisms' names, or letters if the pupils must identify them.",
  label: "Food chain / food web",
  subjects: "Science / Biology / Agricultural Science (feeding relationships, energy flow)",
  fields: [
    linesField("edges", "Who is eaten by whom", "one chain per line, arrows point from the food to the eater:  Grass > Grasshopper > Frog > Snake", (t) => String(t || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean), (v) => (v || []).map(e => (Array.isArray(e) ? e.join(" > ") : e)).join("\n")),
    { key: "title", label: "Title (optional)", type: "text" },
  ],
  defaults: { edges: ["Grass > Grasshopper > Frog > Snake"], title: "" },
  example: { edges: ["Grass > Grasshopper > Frog > Snake", "Grass > Rabbit > Snake", "Rabbit > Hawk", "Snake > Hawk"], title: "" },
  normalize(p) {
    const edges = []; const seen = new Set();
    parseEdges(p.edges).forEach(([a, b]) => { const k = a + ">" + b; if (a !== b && !seen.has(k)) { seen.add(k); edges.push([a, b]); } });
    const nodes = [...new Set(edges.flat())];
    if (edges.length < 1 || nodes.length < 2 || nodes.length > 10 || edges.length > 16) return null;
    // levels = longest path from a source; a cycle (levels never settle) cannot be drawn as a food web
    const level = Object.fromEntries(nodes.map(n => [n, 0]));
    for (let it = 0; it <= nodes.length; it++) {
      let changed = false;
      edges.forEach(([a, b]) => { if (level[b] < level[a] + 1) { level[b] = level[a] + 1; changed = true; } });
      if (!changed) break;
      if (it === nodes.length) return null;
    }
    return { edges, title: str(p.title, 50), level };
  },
  render(p) {
    const real = Object.keys(p.level), L = Math.max(...Object.values(p.level)) + 1;
    // Layered layout. An edge that skips columns is routed through an invisible "lane" slot in each column it crosses,
    // so it never runs through another box. Rows are then ordered by the average row of their neighbours to cut crossings.
    const cols = Array.from({ length: L }, () => []);
    real.forEach(n => cols[p.level[n]].push({ id: n, dummy: false }));
    const chains = p.edges.map(([a, b]) => {
      const ids = [a];
      for (let l = p.level[a] + 1; l < p.level[b]; l++) { const id = `~${a}>${b}~${l}`; cols[l].push({ id, dummy: true }); ids.push(id); }
      ids.push(b);
      return ids;
    });
    const preds = {}, succs = {};
    chains.forEach(ch => { for (let i = 1; i < ch.length; i++) { (preds[ch[i]] = preds[ch[i]] || []).push(ch[i - 1]); (succs[ch[i - 1]] = succs[ch[i - 1]] || []).push(ch[i]); } });
    const row = {};
    const index = () => cols.forEach(c => c.forEach((it, i) => { row[it.id] = i; }));
    index();
    const sweep = (order, nb) => order.forEach(ci => {
      const bary = (it) => { const q = (nb[it.id] || []).map(x => row[x]); return q.length ? q.reduce((a, v) => a + v, 0) / q.length : row[it.id]; };
      cols[ci] = cols[ci].map((it, i) => ({ it, k: bary(it), i })).sort((x, y) => x.k - y.k || x.i - y.i).map(x => x.it);
      cols[ci].forEach((it, i) => { row[it.id] = i; });
    });
    const fwd = [...Array(L).keys()].slice(1), back = [...Array(L).keys()].slice(0, -1).reverse();
    sweep(fwd, preds); sweep(back, succs); sweep(fwd, preds);

    const bw = (n) => Math.max(58, n.length * 7.4 + 18), BH = 30, GAPX = 60, GAPY = 24, top = p.title ? 36 : 14;
    const colW = cols.map(c => { const w = c.filter(i => !i.dummy).map(i => bw(i.id)); return w.length ? Math.max(...w) : 16; });
    const rows = Math.max(...cols.map(c => c.length));
    const fullH = rows * BH + (rows - 1) * GAPY;
    const H = top + fullH + 16, W = colW.reduce((s2, v) => s2 + v, 0) + (L - 1) * GAPX + 28;
    const pos = {}; let x = 14;
    cols.forEach((c, ci) => {
      const colH = c.length * BH + (c.length - 1) * GAPY, y0 = top + (fullH - colH) / 2;
      c.forEach((it, i) => { pos[it.id] = { cx: x + colW[ci] / 2, cy: y0 + i * (BH + GAPY) + BH / 2, w: it.dummy ? 0 : bw(it.id), dummy: it.dummy }; });
      x += colW[ci] + GAPX;
    });
    let o = p.title ? text(W / 2, 15, p.title, { size: 14, bold: true }) : "";
    const clip = (a, b) => {           // where the line from a's centre towards b leaves a's box (plus a small gap)
      if (a.dummy) return [a.cx, a.cy];
      const dx = b.cx - a.cx, dy = b.cy - a.cy, t = Math.min(dx ? (a.w / 2 + 3) / Math.abs(dx) : Infinity, dy ? (BH / 2 + 3) / Math.abs(dy) : Infinity);
      return [a.cx + dx * t, a.cy + dy * t];
    };
    chains.forEach(ch => {
      const P = ch.map(id => pos[id]);
      const s0 = clip(P[0], P[1]), e0 = clip(P[P.length - 1], P[P.length - 2]);
      const pts = [s0, ...P.slice(1, -1).map(q => [q.cx, q.cy]), e0];
      if (pts.length > 2) o += poly(pts.slice(0, -1), { sw: 1.6 });
      const [px, py] = pts[pts.length - 2];
      o += arrow(px, py, e0[0], e0[1], { w: 1.6, head: 9 });
    });
    real.forEach(n => { const q = pos[n]; o += rrect(q.cx - q.w / 2, q.cy - BH / 2, q.w, BH, 6, { fill: "#fff", sw: 1.6 }) + text(q.cx, q.cy, n, { size: 13 }); });
    return svgWrap(W, H, o);
  },
};

/* ═══════════════════════════════════════════════════════════════════
   SCALE READING (measuring cylinder, thermometer, ruler)
   ═══════════════════════════════════════════════════════════════════ */
const SCALE_DEFAULTS = {
  measuring_cylinder: { min: 0, max: 100, step: 2, labelEvery: 5, unit: "cm³", value: 62 },
  thermometer: { min: -10, max: 110, step: 2, labelEvery: 5, unit: "°C", value: 36 },
  ruler: { min: 0, max: 15, step: 0.1, labelEvery: 10, unit: "cm", value: 8.3 },
  meter: { min: 0, max: 5, step: 0.1, labelEvery: 10, unit: "A", value: 2.3 },
};
export const scaleReading = {
  id: "scale_reading",
  promptNote: "the level is drawn but its number is NOT printed (leave showValue false); kind is measuring_cylinder, thermometer, ruler or meter (an ammeter/voltmeter dial: set unit to A or V and give min, max, step, value).",
  label: "Scale reading (measuring cylinder, thermometer, ruler, ammeter/voltmeter dial)",
  subjects: "Science / Mathematics (reading and measuring)",
  fields: [
    { key: "kind", label: "Instrument", type: "select", options: ["measuring_cylinder", "thermometer", "ruler", "meter"] },
    { key: "min", label: "Scale starts at", type: "number" }, { key: "max", label: "Scale ends at", type: "number" },
    { key: "step", label: "Value of one small division", type: "number" },
    { key: "labelEvery", label: "Number every ... small divisions", type: "number" },
    { key: "value", label: "Level / end of the object (what the pupil reads)", type: "number" },
    { key: "start", label: "Ruler only: where the object starts", type: "number" },
    { key: "unit", label: "Unit", type: "text" },
    { key: "showValue", label: "Print the reading on the figure (usually leave OFF)", type: "bool" },
  ],
  defaults: { kind: "measuring_cylinder", ...SCALE_DEFAULTS.measuring_cylinder, start: 0, showValue: false },
  example: { kind: "thermometer", ...SCALE_DEFAULTS.thermometer, start: 0, showValue: false },
  normalize(p) {
    const kind = pick(p.kind, Object.keys(SCALE_DEFAULTS), "measuring_cylinder"), d = SCALE_DEFAULTS[kind];
    let min = num(p.min, d.min, -1000, 1000), max = num(p.max, d.max, -1000, 1000);
    if (!(max > min)) { min = d.min; max = d.max; }
    let step = num(p.step, d.step, 0, 1e6);
    if (!(step > 0)) step = d.step;
    while ((max - min) / step > 120) step *= 2;
    let labelEvery = Math.max(1, Math.round(num(p.labelEvery, d.labelEvery, 1, 100)));
    while ((max - min) / step / labelEvery > 12) labelEvery *= 2;   // never more than about a dozen printed numbers, so they cannot collide
    const value = Math.min(max, Math.max(min, num(p.value, d.value)));
    const start = kind === "ruler" ? Math.min(value, Math.max(min, num(p.start, 0))) : min;
    return { kind, min, max, step, labelEvery, value, start, unit: str(p.unit, 8) || d.unit, showValue: bool(p.showValue) };
  },
  render(p) {
    const n = Math.round((p.max - p.min) / p.step), val = (i) => p.min + i * p.step;
    if (p.kind === "ruler") {
      const W = 520, H = 170, x0 = 30, L = 460, X = (v) => x0 + ((v - p.min) / (p.max - p.min)) * L;
      let o = rrect(x0 - 12, 80, L + 24, 56, 3, { fill: "#fff", sw: 1.8 });
      for (let i = 0; i <= n; i++) {
        const major = i % p.labelEvery === 0, mid = !major && p.labelEvery % 2 === 0 && i % (p.labelEvery / 2) === 0;
        o += line(X(val(i)), 80, X(val(i)), 80 + (major ? 20 : mid ? 14 : 9), { w: major ? 1.5 : 1 });
        if (major) o += text(X(val(i)), 112, fmt(val(i)), { size: 12 });
      }
      o += text(x0 + L + 4, 126, p.unit, { size: 12, anchor: "end" });
      o += rrect(X(p.start), 40, X(p.value) - X(p.start), 28, 2, { fill: GREY, sw: 1.6 })
        + line(X(p.start), 68, X(p.start), 80, { w: 1, dash: "3 2" }) + line(X(p.value), 68, X(p.value), 80, { w: 1, dash: "3 2" });
      if (p.showValue) o += text((X(p.start) + X(p.value)) / 2, 26, `${fmt(p.value - p.start)} ${p.unit}`, { size: 13, bold: true });
      return svgWrap(W, H, o);
    }
    if (p.kind === "meter") {
      const W = 300, H = 215, cx = 150, cy = 196, R = 124, A0 = 158, A1 = 22;
      const ang = (v) => ((A0 - ((v - p.min) / (p.max - p.min)) * (A0 - A1)) * Math.PI) / 180, pt = (a, r) => [cx + r * Math.cos(a), cy - r * Math.sin(a)];
      let o = rrect(8, 8, 284, 200, 12, { fill: "#fff", sw: 2 });
      const a0 = pt(ang(p.min), R), a1 = pt(ang(p.max), R);
      o += `<path d="M ${r2(a0[0])} ${r2(a0[1])} A ${R} ${R} 0 0 1 ${r2(a1[0])} ${r2(a1[1])}" fill="none" stroke="${INK}" stroke-width="1.6"/>`;
      for (let i = 0; i <= n; i++) {
        const major = i % p.labelEvery === 0, a = ang(val(i)), q1 = pt(a, R), q2 = pt(a, R - (major ? 14 : 8));
        o += line(q1[0], q1[1], q2[0], q2[1], { w: major ? 1.6 : 1 });
        if (major) { const t = pt(a, R - 28); o += text(t[0], t[1], fmt(val(i)), { size: 12 }); }
      }
      o += text(cx, cy - 40, p.unit, { size: 26, bold: true });
      const tip = pt(ang(p.value), R - 6);
      o += line(cx, cy, tip[0], tip[1], { w: 2.4 }) + circle(cx, cy, 6, { fill: INK, sw: 0.5 });
      if (p.showValue) o += text(cx, 200, `${fmt(p.value)} ${p.unit}`, { size: 13, bold: true });
      return svgWrap(W, H, o);
    }
    const isCyl = p.kind === "measuring_cylinder", W = 250, H = 330, top = 36, bot = p.kind === "measuring_cylinder" ? 268 : 280, Y = (v) => bot - ((v - p.min) / (p.max - p.min)) * (bot - top), cx = isCyl ? 120 : 110, tw = isCyl ? 56 : 18, xl = cx - tw / 2, xr = cx + tw / 2;
    let o = "";
    if (isCyl) {
      o += `<path d="M ${xl} ${top - 8} L ${xl} ${bot + 12} Q ${xl} ${bot + 16} ${xl - 4} ${bot + 16} L ${xl - 16} ${bot + 16} L ${xl - 16} ${bot + 26} L ${xr + 16} ${bot + 26} L ${xr + 16} ${bot + 16} L ${xr + 4} ${bot + 16} Q ${xr} ${bot + 16} ${xr} ${bot + 12} L ${xr} ${top - 8}" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`
        + line(xl - 4, top - 8, xr + 4, top - 8, { w: 1.8 });
      const yl = Y(p.value);
      o += `<path d="M ${xl + 1} ${yl} Q ${cx} ${yl + 5} ${xr - 1} ${yl} L ${xr - 1} ${bot + 12} L ${xl + 1} ${bot + 12} Z" fill="${GREY}" stroke="none"/>`
        + `<path d="M ${xl + 1} ${yl} Q ${cx} ${yl + 5} ${xr - 1} ${yl}" fill="none" stroke="${INK}" stroke-width="1.4"/>`;
    } else {
      const yl = Y(p.value), bulbY = bot + 22;
      o += `<path d="M ${xl} ${top - 6} L ${xl} ${bot + 6} A 17 17 0 1 0 ${xr} ${bot + 6} L ${xr} ${top - 6} A ${tw / 2} ${tw / 2} 0 0 0 ${xl} ${top - 6} Z" fill="#fff" stroke="${INK}" stroke-width="1.8"/>`
        + circle(cx, bulbY, 12, { fill: DARK, sw: 0.5 }) + rrect(cx - 3.5, yl, 7, bulbY - yl, 1, { fill: DARK, stroke: "none" });
    }
    const n2 = n, side = isCyl ? xl : xr;
    for (let i = 0; i <= n2; i++) {
      const major = i % p.labelEvery === 0, y = Y(val(i));
      const len = major ? 14 : 8;
      o += isCyl ? line(side, y, side + len, y, { w: major ? 1.4 : 1 }) : line(side, y, side + len, y, { w: major ? 1.4 : 1 });
      if (major) o += text(isCyl ? side - 6 : side + len + 5, y, fmt(val(i)), { size: 12, anchor: isCyl ? "end" : "start" });
    }
    o += text(isCyl ? cx : cx + 44, 14, p.unit, { size: 13, bold: true });
    if (p.showValue) o += text(isCyl ? xr + 40 : cx + 60, Y(p.value), `${fmt(p.value)} ${p.unit}`, { size: 13, bold: true, anchor: "start" });
    return svgWrap(W, H, o);
  },
};

/* ═══════════════════════════════════════════════════════════════════
   FORCES ON AN OBJECT
   ═══════════════════════════════════════════════════════════════════ */
const DIRS = { up: -90, down: 90, left: 180, right: 0, up_right: -45, up_left: -135, down_right: 45, down_left: 135, normal: null, up_slope: null, down_slope: null };
/** Screen angle of a force; "normal", "up_slope" and "down_slope" follow the surface (which is tilted by `theta` degrees, rising to the right). */
const dirAngle = (dir, theta) => (dir === "normal" ? -90 - theta : dir === "up_slope" ? -theta : dir === "down_slope" ? 180 - theta : DIRS[dir]);
const parseForces = (v) => {
  const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split(/\r?\n/) : [];
  return arr.slice(0, 6).map(f => {
    if (isObj(f)) return { dir: String(f.dir || "").toLowerCase().replace(/[\s-]+/g, "_"), label: str(f.label, 14), size: num(f.size, 1, 0.3, 4) };
    const [d, l, s2] = String(f ?? "").split(",").map(x => x.trim());
    return { dir: String(d || "").toLowerCase().replace(/[\s-]+/g, "_"), label: str(l, 14), size: num(s2, 1, 0.3, 4) };
  }).filter(f => f.dir in DIRS);
};
export const forces = {
  id: "forces",
  label: "Forces on an object (flat or on a slope)",
  subjects: "Science / Physics (balanced and unbalanced forces, weight, friction, resultant force, inclined plane)",
  promptNote: "forces is a list of {dir, label, size}; dir is up, down, left, right, up-right, up-left, down-right or down-left (page directions), or on a slope normal, up-slope, down-slope (relative to the surface); size scales the arrow length. Set incline to an angle in degrees (1 to 60) to put the object on a slope; weight is then dir down.",
  fields: [
    { key: "object", label: "Object", type: "select", options: ["block", "ball"] },
    { key: "objectLabel", label: "Text inside the object (optional)", type: "text", help: "e.g. 5 kg" },
    { key: "incline", label: "Slope angle in degrees (0 = flat ground)", type: "number" },
    linesField("forces", "Forces", "one per line:  direction, label, relative size   e.g.  up, R, 1   (directions: up, down, left, right, up-right, up-left, down-right, down-left; on a slope also normal, up-slope, down-slope)", (t) => parseForces(t), (v) => (v || []).map(f => `${f.dir.replace(/_/g, "-")}, ${f.label}, ${f.size}`).join("\n")),
    { key: "ground", label: "Draw the ground under the object", type: "bool" },
  ],
  defaults: { object: "block", objectLabel: "", incline: 0, forces: [{ dir: "up", label: "R", size: 1 }, { dir: "down", label: "W", size: 1 }, { dir: "right", label: "P", size: 1.4 }, { dir: "left", label: "F", size: 0.8 }], ground: true },
  example: { object: "block", objectLabel: "", incline: 0, forces: [{ dir: "up", label: "R", size: 1 }, { dir: "down", label: "W", size: 1 }, { dir: "right", label: "20 N", size: 1.5 }, { dir: "left", label: "5 N", size: 0.6 }], ground: true },
  normalize(p) {
    const f = parseForces(p.forces);
    return f.length ? { object: pick(p.object, ["block", "ball"], "block"), objectLabel: str(p.objectLabel, 10), incline: Math.round(num(p.incline, 0, 0, 60)), forces: f, ground: bool(p.ground, true) } : null;
  },
  render(p) {
    const th = p.incline, W = 440, H = th ? 350 : 330, cx = 220, cy = th ? 165 : 150, bw = 90, bh = 60, rad = 32, rot = `rotate(${-th} ${cx} ${cy})`;
    let o = "";
    // the object and the ground are drawn in a group tilted with the slope, so they stay square to each other
    let body = "";
    if (p.ground) {
      const gy = p.object === "ball" ? cy + rad : cy + bh / 2, half = th ? 175 : 190;
      body += line(cx - half, gy, cx + half, gy, { w: 1.8 });
      for (let x = cx - half; x < cx + half; x += 12) body += line(x, gy, x - 8, gy + 10, { w: 1 });
    }
    body += p.object === "ball" ? circle(cx, cy, rad, { fill: GREY, sw: 1.8 }) : `<rect x="${cx - bw / 2}" y="${cy - bh / 2}" width="${bw}" height="${bh}" fill="${GREY}" stroke="${INK}" stroke-width="1.8"/>`;
    o += th ? `<g transform="${rot}">${body}</g>` : body;
    // every force acts from the centre of the object, as in a textbook free-body diagram
    p.forces.forEach(f => {
      const deg = dirAngle(f.dir, th), a = (deg * Math.PI) / 180, dx = Math.cos(a), dy = Math.sin(a);
      const la = ((deg + th) * Math.PI) / 180, lx0 = Math.cos(la), ly0 = Math.sin(la);   // direction in the object's own (tilted) frame
      const edge = p.object === "ball" ? rad : Math.min(lx0 ? (bw / 2) / Math.abs(lx0) : Infinity, ly0 ? (bh / 2) / Math.abs(ly0) : Infinity);
      const len = 34 + 26 * f.size, ex = cx + dx * (edge + len), ey = cy + dy * (edge + len);
      o += arrow(cx, cy, ex, ey, { w: 2.4, head: 11 });
      const lx = ex + dx * 14 + (Math.abs(dx) < 0.3 ? 0 : dx > 0 ? 4 : -4), ly = ey + dy * 12;
      o += text(lx, ly, f.label, { size: 15, bold: true, anchor: Math.abs(dx) < 0.3 ? "middle" : dx > 0 ? "start" : "end" });
    });
    o += circle(cx, cy, 3.4, { fill: INK, sw: 0.5 });
    o += text(cx - (p.object === "ball" ? 0 : 22), cy + (p.object === "ball" ? 0 : -16), p.objectLabel, { size: 13 });
    if (th) {   // angle of the slope, marked against a horizontal reference at its foot
      const gy = (p.object === "ball" ? rad : bh / 2), c = Math.cos((th * Math.PI) / 180), sn = Math.sin((th * Math.PI) / 180);
      const ex = cx + -175 * c + gy * sn, ey = cy + 175 * sn + gy * c;
      o += line(ex, ey, ex + 95, ey, { w: 1, dash: "4 3" }) + text(ex + 70, ey - 9, `${th}°`, { size: 13, bold: true });
    }
    return svgWrap(W, H, o);
  },
};

/* ═══════════════════════════════════════════════════════════════════
   LABORATORY APPARATUS
   ═══════════════════════════════════════════════════════════════════ */
const LIQ = "#e2e2e2";
const APPARATUS = {
  filtration: {
    label: "Filtration",
    parts: { funnel: [270, 76, 336, 44], filter_paper: [144, 82, 60, 44], residue: [200, 120, 336, 108], filtrate: [236, 246, 336, 232], beaker: [270, 214, 336, 268], stand: [58, 140, 60, 168] },
    draw: () => {
      let o = "";
      o += `<path d="M 130 168 L 130 268 L 270 268 L 270 168" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>` + line(124, 168, 136, 168, { w: 1.8 }) + line(264, 168, 276, 168, { w: 1.8 });
      o += `<rect x="131" y="226" width="138" height="41" fill="${LIQ}"/>` + line(131, 226, 269, 226, { w: 1.1 });
      o += `<polygon points="118,64 282,64 206,136 206,200 194,200 194,136" fill="#fff" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`;
      o += `<polygon points="128,69 272,69 200,128" fill="none" stroke="${INK}" stroke-width="1.1" stroke-dasharray="4 3"/>`;
      o += `<polygon points="178,112 222,112 200,128" fill="${MID}" stroke="none"/>`;
      o += circle(200, 214, 2.6, { fill: INK, sw: 0.5 }) + circle(200, 205, 1.8, { fill: INK, sw: 0.5 });
      // retort stand and ring supporting the funnel
      o += line(66, 268, 66, 60, { w: 3 }) + line(40, 268, 100, 268, { w: 3 }) + line(66, 110, 128, 100, { w: 2.4 });
      return o;
    },
  },
  distillation: {
    label: "Simple distillation",
    parts: { flask: [54, 198, 22, 186], mixture: [80, 230, 22, 236], thermometer: [95, 70, 150, 36], heat: [95, 262, 22, 296], condenser: [255, 158, 262, 98], water_out: [205, 113, 184, 96], water_in: [315, 213, 342, 232], distillate: [365, 294, 424, 294] },
    draw: () => {
      let o = "";
      // heat: gauze on a tripod, Bunsen burner and flame
      o += line(52, 258, 138, 258, { w: 3 }) + line(60, 258, 46, 308, { w: 2.2 }) + line(130, 258, 144, 308, { w: 2.2 });
      o += `<path d="M 95 288 C 82 278 87 266 95 258 C 103 266 108 278 95 288 Z" fill="${MID}" stroke="${INK}" stroke-width="1.3"/>` + rrect(89, 288, 12, 16, 0, { fill: "#fff", sw: 1.5 }) + rrect(77, 304, 36, 6, 0, { fill: DARK, sw: 1.2 });
      // round-bottomed flask holding the mixture
      o += `<path d="M 53.6 212 A 42 42 0 0 0 136.4 212 Z" fill="${LIQ}" stroke="none"/>` + circle(95, 205, 42, { sw: 1.8 }) + `<rect x="88" y="118" width="14" height="46" fill="#fff" stroke="none"/>`;
      o += line(87, 118, 87, 164, { w: 1.8 }) + line(103, 118, 103, 164, { w: 1.8 }) + line(55, 212, 135, 212, { w: 1 });
      o += `<polygon points="83,108 107,108 103,120 87,120" fill="${DARK}" stroke="${INK}" stroke-width="1"/>`;
      // thermometer through the stopper, bulb level with the side arm
      o += rrect(92, 54, 6, 92, 3, { fill: "#fff", sw: 1.3 }) + circle(95, 149, 4.5, { fill: "#fff", sw: 1.3 }) + line(95, 90, 95, 146, { w: 1.4 });
      // side arm
      o += `<path d="M 103 134 L 166 134 L 173 139" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`;
      // Liebig condenser: water jacket round an inner tube, sloping downwards
      o += `<polygon points="173,128 337,176 337,198 173,150" fill="#fff" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`;
      o += line(173, 135, 352, 187.5, { w: 1.3 }) + line(173, 143, 352, 195.5, { w: 1.3 });
      o += rrect(201, 112, 8, 26, 0, { fill: "#fff", sw: 1.6 }) + arrow(226, 130, 226, 106, { w: 1.6, head: 8 });   // water out: top, higher end
      o += rrect(311, 190, 8, 24, 0, { fill: "#fff", sw: 1.6 }) + arrow(296, 222, 296, 202, { w: 1.6, head: 8 });  // water in: bottom, lower end
      // distillate collects in a beaker
      o += circle(354, 212, 2.2, { fill: INK, sw: 0.5 }) + circle(356, 228, 2.2, { fill: INK, sw: 0.5 });
      o += `<path d="M 332 244 L 332 308 L 398 308 L 398 244" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>` + `<rect x="333" y="284" width="64" height="23" fill="${LIQ}"/>` + line(333, 284, 397, 284, { w: 1 });
      return o;
    },
  },
  gas_collection: {
    label: "Collecting a gas over water",
    parts: { flask: [55, 188, 14, 226], reagents: [92, 178, 14, 168], delivery_tube: [150, 66, 190, 34], trough: [402, 258, 428, 258], water: [330, 244, 428, 290], gas_jar: [292, 140, 372, 104], gas: [262, 142, 190, 120] },
    draw: () => {
      let o = "";
      o += `<polygon points="52,196 132,196 108,126 76,126" fill="#fff" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>` + `<polygon points="58,190 126,190 120,166 64,166" fill="${LIQ}" stroke="none"/>`;
      o += line(76, 126, 76, 100, { w: 1.8 }) + line(108, 126, 108, 100, { w: 1.8 }) + `<polygon points="74,100 110,100 106,112 78,112" fill="${DARK}" stroke="${INK}" stroke-width="1"/>`;
      o += `<path d="M 92 106 L 92 66 L 214 66 L 214 252 L 262 252 L 262 232" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>`;
      o += `<path d="M 160 262 L 160 286 L 400 286 L 400 262" fill="none" stroke="${INK}" stroke-width="0"/>`;
      o += `<rect x="160" y="226" width="240" height="60" fill="${LIQ}" stroke="none"/>` + `<path d="M 158 196 L 158 288 L 402 288 L 402 196" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>` + line(158, 226, 402, 226, { w: 1.1 });
      o += `<path d="M 232 232 L 232 132 Q 232 118 246 118 L 278 118 Q 292 118 292 132 L 292 232" fill="#fff" stroke="${INK}" stroke-width="1.8"/>`;
      o += `<rect x="233" y="164" width="58" height="62" fill="${LIQ}" stroke="none"/>` + line(233, 164, 291, 164, { w: 1.1 });
      o += `<path d="M 92 106 L 92 66 L 214 66 L 214 252 L 262 252 L 262 232" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>`;
      o += circle(262, 214, 3.2, { fill: "#fff", sw: 1.2 }) + circle(266, 194, 2.8, { fill: "#fff", sw: 1.2 }) + circle(260, 176, 2.4, { fill: "#fff", sw: 1.2 });
      return o;
    },
  },
  evaporation: {
    label: "Evaporating a solution",
    parts: { evaporating_basin: [116, 152, 40, 128], solution: [200, 168, 330, 150], tripod: [89, 252, 40, 262], gauze: [250, 199, 330, 196], bunsen_burner: [210, 270, 330, 272], flame: [200, 236, 330, 234] },
    draw: () => {
      let o = "";
      o += line(100, 204, 78, 304, { w: 2.4 }) + line(300, 204, 322, 304, { w: 2.4 });
      o += rrect(96, 194, 208, 10, 0, { fill: "#fff", sw: 1.8 });
      for (let x = 104; x < 296; x += 14) o += line(x, 194, x + 7, 204, { w: 0.9 });
      o += `<path d="M 112.9 146 A 90 64 0 0 0 287.1 146 Z" fill="${LIQ}" stroke="none"/>` + `<path d="M 110 130 A 90 64 0 0 0 290 130" fill="none" stroke="${INK}" stroke-width="1.8"/>` + line(104, 130, 296, 130, { w: 1.8 }) + line(112.9, 146, 287.1, 146, { w: 1 });
      o += `<path d="M 200 258 C 178 244 185 226 200 210 C 215 226 222 244 200 258 Z" fill="${MID}" stroke="${INK}" stroke-width="1.4"/>`;
      o += rrect(190, 258, 20, 24, 0, { fill: "#fff", sw: 1.6 }) + rrect(170, 282, 60, 8, 0, { fill: DARK, sw: 1.2 });
      return o;
    },
  },
};
const partList = (kind) => Object.keys(APPARATUS[kind].parts);

export const apparatus = {
  id: "apparatus",
  promptNote: "kind is filtration, distillation, gas_collection or evaporation. labels maps a part to the label to print: filtration parts funnel, filter_paper, residue, filtrate, beaker; distillation parts flask, mixture, thermometer, heat, condenser, water_in, water_out, distillate; gas_collection parts flask, reagents, delivery_tube, trough, water, gas_jar, gas; evaporation parts evaporating_basin, solution, tripod, gauze, bunsen_burner, flame. Label the parts the pupils must identify with single capital letters (never their names).",
  label: "Laboratory apparatus (filtration, distillation, gas collection, evaporation)",
  subjects: "Science / Chemistry (separating mixtures, collecting gases, heating)",
  fields: [
    { key: "kind", label: "Set-up", type: "select", options: Object.keys(APPARATUS) },
    mapField("labels", "Labels", "one per line, part: label   e.g.  funnel: A   (parts: see the list below; leave empty to label every part with A, B, C...)"),
    { key: "parts", label: "Parts you can label", type: "text", help: "filtration: funnel, filter_paper, residue, filtrate, beaker.  distillation: flask, mixture, thermometer, heat, condenser, water_in, water_out, distillate.  gas_collection: flask, reagents, delivery_tube, trough, water, gas_jar, gas.  evaporation: evaporating_basin, solution, tripod, gauze, bunsen_burner, flame." },
  ],
  defaults: { kind: "filtration", labels: {}, parts: "" },
  example: { kind: "filtration", labels: { funnel: "A", filter_paper: "B", residue: "C", filtrate: "D" } },
  normalize(p) {
    const kind = pick(p.kind, Object.keys(APPARATUS), "filtration"), keys = partList(kind);
    let labels = strMap(isObj(p.labels) ? p.labels : {}, keys, 14);
    // blank labels are removed above; if nothing usable was given, label every part A, B, C... so the figure is never unlabelled
    if (!Object.keys(labels).length) labels = Object.fromEntries(keys.filter(k => k !== "stand").map((k, i) => [k, LETTERS[i]]));
    return { kind, labels };
  },
  render(p) {
    const def = APPARATUS[p.kind], W = 450, H = 322;
    let o = def.draw();
    Object.entries(p.labels).forEach(([k, lab]) => {
      const a = def.parts[k]; if (!a) return;
      o += callout(a[0], a[1], a[2], a[3], lab, a[2] >= a[0] ? "start" : "end");
    });
    return svgWrap(W, H, o);
  },
};

/* ═══════════════════════════════════════════════════════════════════
   CELLS
   ═══════════════════════════════════════════════════════════════════ */
const CELLS = {
  plant_cell: { label: "Plant cell", parts: { cell_wall: [40, 150, 22, 150], cell_membrane: [48, 96, 22, 82], cytoplasm: [86, 190, 22, 232], nucleus: [236, 112, 436, 96], vacuole: [165, 150, 436, 166], chloroplast: [236, 210, 436, 226], mitochondrion: [112, 212, 436, 262] } },
  animal_cell: { label: "Animal cell", parts: { cell_membrane: [45, 160, 22, 120], cytoplasm: [90, 190, 22, 236], nucleus: [214, 144, 436, 112], mitochondrion: [252, 206, 436, 232], vacuole: [128, 112, 22, 62] } },
};
const dots = (cx, cy, rx, ry, n, seed = 7) => {
  let s = "", a = seed;
  for (let i = 0; i < n; i++) { a = (a * 9301 + 49297) % 233280; const t = a / 233280; a = (a * 9301 + 49297) % 233280; const q = a / 233280; const ang = t * 2 * Math.PI, rr = Math.sqrt(q) * 0.92; s += circle(cx + Math.cos(ang) * rx * rr, cy + Math.sin(ang) * ry * rr, 0.9, { fill: MID, sw: 0.3, stroke: MID }); }
  return s;
};
const mito = (x, y, rot = 0) => `<g transform="translate(${x} ${y}) rotate(${rot})">${ellipse(0, 0, 15, 8, { fill: "#fff", sw: 1.4 })}<path d="M -10 0 L -6 -4 L -3 4 L 1 -4 L 4 4 L 8 -3" fill="none" stroke="${INK}" stroke-width="1"/></g>`;
const chloro = (x, y, rot = 0) => `<g transform="translate(${x} ${y}) rotate(${rot})">${ellipse(0, 0, 16, 9, { fill: GREY, sw: 1.4 })}${line(-9, -2, 9, -2, { w: 0.9 })}${line(-9, 2, 9, 2, { w: 0.9 })}</g>`;
export const cell = {
  id: "cell",
  promptNote: "kind is plant_cell or animal_cell. labels maps a part to a letter: plant parts cell_wall, cell_membrane, cytoplasm, nucleus, vacuole, chloroplast, mitochondrion; animal parts cell_membrane, cytoplasm, nucleus, mitochondrion, vacuole. Use single capital letters, never the part names.",
  label: "Plant or animal cell",
  subjects: "Science / Biology (cell structure, organelles)",
  fields: [
    { key: "kind", label: "Cell", type: "select", options: Object.keys(CELLS) },
    mapField("labels", "Labels", "one per line, part: label   e.g.  nucleus: A   (plant parts: cell_wall, cell_membrane, cytoplasm, nucleus, vacuole, chloroplast, mitochondrion.  animal parts: cell_membrane, cytoplasm, nucleus, mitochondrion, vacuole)"),
  ],
  defaults: { kind: "plant_cell", labels: {} },
  example: { kind: "plant_cell", labels: { cell_wall: "A", nucleus: "B", vacuole: "C", chloroplast: "D" } },
  normalize(p) {
    const kind = pick(p.kind, Object.keys(CELLS), "plant_cell"), keys = Object.keys(CELLS[kind].parts);
    let labels = strMap(isObj(p.labels) ? p.labels : {}, keys, 14);
    if (!Object.keys(labels).length) labels = Object.fromEntries(keys.map((k, i) => [k, LETTERS[i]]));
    return { kind, labels };
  },
  render(p) {
    const W = 460, H = 320, SHIFT = 30;
    let o = "";
    if (p.kind === "plant_cell") {
      o += rrect(40, 40, 230, 220, 20, { fill: "#fff", sw: 4 }) + rrect(48, 48, 214, 204, 15, { fill: "#fff", sw: 1.3 });
      o += dots(155, 150, 100, 95, 46);
      o += ellipse(165, 150, 56, 70, { fill: "#fff", sw: 1.6 });
      o += circle(236, 112, 30, { fill: GREY, sw: 1.8 }) + circle(240, 108, 8, { fill: DARK, sw: 0.5 });
      o += chloro(236, 210, -25) + chloro(104, 100, 20) + mito(112, 212, 10) + mito(190, 236, -12);
    } else {
      const pts = []; for (let i = 0; i <= 72; i++) { const a = (i / 72) * 2 * Math.PI, r = 1 + 0.045 * Math.sin(3 * a + 0.6) + 0.03 * Math.sin(5 * a); pts.push([160 + 118 * r * Math.cos(a), 160 + 108 * r * Math.sin(a)]); }
      o += poly(pts, { fill: "#fff", sw: 2.4, close: true });
      o += dots(160, 160, 105, 95, 52, 11);
      o += circle(214, 144, 36, { fill: GREY, sw: 1.8 }) + circle(220, 140, 10, { fill: DARK, sw: 0.5 });
      o += mito(252, 206, -20) + mito(110, 206, 15) + mito(176, 238, -5) + circle(128, 112, 13, { fill: "#fff", sw: 1.3 });
    }
    o = `<g transform="translate(${SHIFT} 0)">${o}</g>`;
    Object.entries(p.labels).forEach(([k, lab]) => { const a = CELLS[p.kind].parts[k]; if (a) o += callout(a[0] + SHIFT, a[1], a[2], a[3], lab, a[2] >= a[0] + SHIFT ? "start" : "end"); });
    return svgWrap(W, H, o);
  },
};

/* ═══════════════════════════════════════════════════════════════════
   LENS RAY DIAGRAM
   ═══════════════════════════════════════════════════════════════════ */
export const lens = {
  id: "lens",
  promptNote: "kind is convex or concave; objectDistance and focalLength are in the same unit. show is \"setup\" (object, lens and focal points only) or \"full\" (also the rays and the image, worked out exactly). USE \"setup\" whenever the question asks the pupil to find, state, describe or construct the image or its position, size or nature, because \"full\" prints the answer; use \"full\" only for a worked example.",
  label: "Lens ray diagram",
  subjects: "Science / Physics (convex and concave lenses, real and virtual images)",
  fields: [
    { key: "kind", label: "Lens", type: "select", options: ["convex", "concave"] },
    { key: "objectDistance", label: "Object distance from the lens", type: "number" },
    { key: "focalLength", label: "Focal length", type: "number" },
    { key: "unit", label: "Unit", type: "text" },
    { key: "show", label: "What to draw", type: "select", options: ["setup", "full"], help: "setup = object, lens and focal points only (the pupil finds the image). full = also the rays and the image (a worked example or a marking answer)" },
    { key: "objectDistanceLabel", label: "Printed object distance (optional)", type: "text", help: "e.g. 30 cm" },
    { key: "focalLengthLabel", label: "Printed focal length (optional)", type: "text", help: "e.g. 10 cm" },
  ],
  defaults: { kind: "convex", objectDistance: 30, focalLength: 10, unit: "cm", show: "full", objectDistanceLabel: "", focalLengthLabel: "" },
  example: { kind: "convex", objectDistance: 30, focalLength: 10, unit: "cm", show: "full", objectDistanceLabel: "30 cm", focalLengthLabel: "10 cm" },
  normalize(p) {
    if (!(Number(p.focalLength) > 0) || !(Number(p.objectDistance) > 0)) return null;   // zero or negative distances are not a lens problem
    const f = num(p.focalLength, NaN, 0.1, 1000), uo = num(p.objectDistance, NaN, 0.1, 1000);
    if (!(f > 0) || !(uo > 0)) return null;
    return { kind: pick(p.kind, ["convex", "concave"], "convex"), show: pick(p.show, ["setup", "full"], "full"), objectDistance: uo, focalLength: f, unit: str(p.unit, 6) || "cm", objectDistanceLabel: str(p.objectDistanceLabel, 12), focalLengthLabel: str(p.focalLengthLabel, 12) };
  },
  render(p) {
    const convex = p.kind === "convex", f = p.focalLength, uo = p.objectDistance;
    const atFocus = convex && Math.abs(uo - f) < 0.02 * f;
    const v = atFocus ? Infinity : convex ? (uo * f) / (uo - f) : -(uo * f) / (uo + f);   // signed: > 0 real (right), < 0 virtual (left)
    const m = atFocus ? 0 : -v / uo;                                                      // magnification (negative = inverted)
    const virtual = !atFocus && v < 0;
    const W = 560, H = 330, cy = 165, lx = 290;
    const leftExt = Math.max(uo, virtual ? Math.abs(v) : 0, 2 * f) * 1.04, rightExt = Math.max(v > 0 && Number.isFinite(v) ? v : 0, 2 * f) * 1.04;
    const s = Math.min(240 / leftExt, 240 / rightExt);
    let hObj = Math.min(0.28 * Math.min(uo, 3 * f), 90 / s * 0.55);
    if (Number.isFinite(m) && Math.abs(m) * hObj * s > 85) hObj = 85 / (Math.abs(m) * s);
    hObj = Math.max(hObj, 8 / s);
    const hPx = hObj * s, X = (d) => lx + d * s;
    let o = line(20, cy, W - 20, cy, { w: 1.4 }) + arrowHead(W - 14, cy, 0, 7);
    // lens
    const lh = 108;
    o += convex
      ? `<path d="M ${lx} ${cy - lh} Q ${lx + 16} ${cy} ${lx} ${cy + lh} Q ${lx - 16} ${cy} ${lx} ${cy - lh} Z" fill="#f2f2f2" stroke="${INK}" stroke-width="1.8"/>` + arrowHead(lx, cy - lh - 2, -Math.PI / 2, 9) + arrowHead(lx, cy + lh + 2, Math.PI / 2, 9)
      : `<path d="M ${lx - 11} ${cy - lh} Q ${lx} ${cy} ${lx - 11} ${cy + lh} L ${lx + 11} ${cy + lh} Q ${lx} ${cy} ${lx + 11} ${cy - lh} Z" fill="#f2f2f2" stroke="${INK}" stroke-width="1.8"/>` + arrowHead(lx - 11, cy - lh - 2, -Math.PI / 2, 8) + arrowHead(lx + 11, cy - lh - 2, -Math.PI / 2, 8) + arrowHead(lx - 11, cy + lh + 2, Math.PI / 2, 8) + arrowHead(lx + 11, cy + lh + 2, Math.PI / 2, 8);
    // focal points
    const tick = (d, lab) => line(X(d), cy - 5, X(d), cy + 5, { w: 1.5 }) + text(X(d), cy + 19, lab, { size: 13, bold: true });
    o += tick(-f, "F") + tick(f, "F") + tick(-2 * f, "2F") + tick(2 * f, "2F");
    // object
    const ox = X(-uo), oy = cy - hPx;
    o += arrow(ox, cy, ox, oy, { w: 2.6, head: 10 }) + text(ox, oy - 12, "O", { size: 14, bold: true });
    // rays from the top of the object
    const tipY = oy, endX = W - 26, rightLen = endX - lx;
    const slopeCentre = (cy - tipY) / (lx - ox);                       // ray through the optical centre (undeviated)
    const yCentre = (x) => tipY + slopeCentre * (x - ox);
    if (p.show === "setup") {
      if (p.objectDistanceLabel) o += arrow(ox, cy + 44, lx, cy + 44, { both: true, w: 1.3, head: 7 }) + text((ox + lx) / 2, cy + 58, p.objectDistanceLabel, { size: 13 });
      if (p.focalLengthLabel) o += arrow(lx, cy + 44, X(f), cy + 44, { both: true, w: 1.3, head: 7 }) + text((lx + X(f)) / 2, cy + 58, p.focalLengthLabel, { size: 13 });
      return svgWrap(W, H, o);
    }
    // rays are clipped so they never leave the page
    const clipTo = (x0, y0, slope, xEnd) => {
      let x1 = xEnd, y1v = y0 + slope * (xEnd - x0);
      if (y1v < 10 || y1v > H - 10) { y1v = y1v < 10 ? 10 : H - 10; x1 = x0 + (y1v - y0) / slope; }
      return [x1, y1v];
    };
    // ray 1: parallel to the axis, then bent through (or away from) the principal focus
    const fx = convex ? X(f) : X(-f), slope1 = (cy - tipY) / (fx - lx);
    const y1 = (x) => tipY + slope1 * (x - lx);
    const e1 = clipTo(lx, tipY, slope1, endX), e2 = clipTo(ox, tipY, slopeCentre, endX);
    o += line(ox, tipY, lx, tipY, { w: 1.5 }) + arrowHead(ox + (lx - ox) * 0.5, tipY, 0, 7);
    o += line(lx, tipY, e1[0], e1[1], { w: 1.5 }) + arrowHead(lx + (e1[0] - lx) * 0.62, y1(lx + (e1[0] - lx) * 0.62), Math.atan2(slope1, 1), 7);
    // ray 2: through the optical centre
    o += line(ox, tipY, e2[0], e2[1], { w: 1.5 }) + arrowHead(ox + (lx - ox) * 0.5, yCentre(ox + (lx - ox) * 0.5), Math.atan2(slopeCentre, 1), 7) + arrowHead(lx + (e2[0] - lx) * 0.5, yCentre(lx + (e2[0] - lx) * 0.5), Math.atan2(slopeCentre, 1), 7);
    if (!convex || virtual) { // virtual image: both emergent rays are traced back (dashed) to where they appear to meet
      const ix = X(v);
      o += line(lx, y1(lx), ix, y1(ix), { w: 1.2, dash: "5 4" });
      if (ix < ox) o += line(ox, tipY, ix, yCentre(ix), { w: 1.2, dash: "5 4" });
    }
    if (!atFocus) {
      const ix = X(v), tip = cy - m * hPx;   // magnification m < 0 puts the tip below the axis (inverted image)
      o += arrow(ix, cy, ix, tip, { w: 2.6, head: 10, dash: virtual ? "5 3" : "" }) + text(ix, tip + (tip < cy ? -12 : 14), "I", { size: 14, bold: true });
    }
    // printed distances
    if (p.objectDistanceLabel) o += arrow(ox, cy + 44, lx, cy + 44, { both: true, w: 1.3, head: 7 }) + text((ox + lx) / 2, cy + 58, p.objectDistanceLabel, { size: 13 });
    if (p.focalLengthLabel) o += arrow(lx, cy + 44, X(f), cy + 44, { both: true, w: 1.3, head: 7 }) + text((lx + X(f)) / 2, cy + 58, p.focalLengthLabel, { size: 13 });
    return svgWrap(W, H, o);
  },
};


/* ═══════════════════════════════════════════════════════════════════
   HUMAN HEART (schematic, front view)
   ═══════════════════════════════════════════════════════════════════ */
// part -> [anchor x, anchor y, label x, label y]; the anchor sits ON the part
const HEART_PARTS = {
  vena_cava: [168, 62, 62, 40], right_atrium: [168, 146, 40, 150], right_ventricle: [186, 236, 40, 262], tricuspid_valve: [188, 204, 40, 206],
  aorta: [345, 74, 424, 52], pulmonary_artery: [260, 59, 292, 24], pulmonary_vein: [382, 134, 436, 112],
  left_atrium: [300, 148, 436, 166], bicuspid_valve: [282, 206, 436, 200], left_ventricle: [292, 252, 436, 270], septum: [235, 224, 100, 318],
};
export const heart = {
  id: "heart",
  label: "Human heart (labelled chambers, vessels and valves)",
  subjects: "Science / Biology (circulatory system, blood flow)",
  promptNote: "labels maps a part to the label to print. Parts: vena_cava, right_atrium, right_ventricle, tricuspid_valve, aorta, pulmonary_artery, pulmonary_vein, left_atrium, bicuspid_valve, left_ventricle, septum. Label the parts the pupils must identify with single capital letters (never their names). The heart is drawn as seen from the front, so the right side of the body is on the left of the page.",
  fields: [
    mapField("labels", "Labels", "one per line, part: label   e.g.  left_ventricle: B   (parts: vena_cava, right_atrium, right_ventricle, tricuspid_valve, aorta, pulmonary_artery, pulmonary_vein, left_atrium, bicuspid_valve, left_ventricle, septum; leave empty to letter every part)"),
  ],
  defaults: { labels: {} },
  example: { labels: { right_atrium: "A", left_ventricle: "B", aorta: "C", vena_cava: "D" } },
  normalize(p) {
    const keys = Object.keys(HEART_PARTS);
    let labels = strMap(isObj(p.labels) ? p.labels : {}, keys, 14);
    if (!Object.keys(labels).length) labels = Object.fromEntries(keys.map((k, i) => [k, LETTERS[i]]));
    return { labels };
  },
  render(p) {
    const W = 480, H = 350;
    const tube = (d, w = 24) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w + 4}" stroke-linecap="butt"/><path d="${d}" fill="none" stroke="#e9e9e9" stroke-width="${w}" stroke-linecap="butt"/>`;
    let o = "";
    // great vessels sit behind the chambers
    o += tube("M 262 130 C 262 42, 345 30, 345 104 L 345 150", 26);                                   // aorta (arch)
    o += tube("M 212 130 L 212 80", 22) + tube("M 212 86 C 224 62, 262 54, 296 62", 18);   // pulmonary trunk and its branch (the other branch would cross the vena cava)
    o += tube("M 168 34 L 168 118", 24);                                                                // vena cava
    o += tube("M 330 148 L 412 126", 14) + tube("M 330 168 L 412 158", 14);                            // pulmonary veins
    const chamber = (d, fill = "#f4f4f4") => `<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>`;
    o += chamber("M 132 124 C 132 102 158 98 190 106 L 228 114 L 228 180 L 148 180 C 134 168 130 146 132 124 Z");           // right atrium
    o += chamber("M 338 128 C 338 106 312 100 282 108 L 242 116 L 242 180 L 322 180 C 336 170 340 150 338 128 Z");         // left atrium
    o += chamber("M 148 180 L 228 180 L 228 274 C 206 298 172 286 158 250 C 150 228 146 204 148 180 Z");                   // right ventricle
    o += chamber("M 242 180 L 322 180 C 336 226 328 282 292 318 C 266 340 242 318 242 270 Z", "#ececec");                  // left ventricle (thicker wall)
    o += `<path d="M 228 114 L 242 116 L 242 270 L 228 274 Z" fill="#777" stroke="${INK}" stroke-width="1.6"/>`;           // septum
    // atrio-ventricular valves: two flaps closing the opening into each ventricle
    o += `<path d="M 156 182 L 188 204 L 222 182" fill="none" stroke="${INK}" stroke-width="2"/><path d="M 250 182 L 282 206 L 316 182" fill="none" stroke="${INK}" stroke-width="2"/>`;
    Object.entries(p.labels).forEach(([k, lab]) => { const a = HEART_PARTS[k]; if (a) o += callout(a[0], a[1], a[2], a[3], lab, a[2] >= a[0] ? "start" : "end"); });
    return svgWrap(W, H, o);
  },
};

export const _templatesScience = [xyGraph, wave, foodWeb, scaleReading, forces, apparatus, cell, lens, heart];
