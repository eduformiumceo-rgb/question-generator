/**
 * svgSafety.js - the ONE place that decides whether an SVG may be shown or printed,
 * and whether an AI-drawn figure is good enough to keep.
 *
 *   isSafeGeneratedSVG(svg)   security allowlist (no script, no external refs, no unknown tags)
 *   lintFigureSVG(svg, opts)  quality gate for freehand AI drawings: cut-off or overlapping labels,
 *                             missing letters, NaN coordinates, near-empty drawings
 *   requiredLabels(text)      the label letters a figure description promises ("parts A to E")
 *
 * Pure functions, no imports: mirrored byte-for-byte to functions/_shared/ (see scripts/sync-shared.mjs)
 * so the server can reject a bad drawing and ask the model to fix it BEFORE the teacher ever sees it.
 */

/**
 * Strict allowlist check on any SVG before it is inlined into the printable
 * page. Only drawing elements and presentation attributes pass: no script,
 * foreignObject, style blocks, event handlers, external references or
 * anything the parser can't account for. Anything that fails is treated as
 * "not drawable" and falls back to the text placeholder.
 */
const SVG_TAGS = new Set(["svg", "g", "defs", "line", "rect", "circle", "ellipse", "polyline", "polygon", "path", "text", "tspan", "textpath", "title", "desc", "pattern", "marker"]);
const SVG_ATTRS = new Set([
  "xmlns", "xmlns:xlink", "viewbox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "d", "points",
  "fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "stroke-opacity", "fill-opacity", "opacity", "fill-rule",
  "transform", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "dx", "dy", "paint-order",
  "letter-spacing", "textlength", "lengthadjust", "startoffset", "id", "role", "aria-label", "preserveaspectratio", "patternunits", "orient",
  "markerwidth", "markerheight", "refx", "refy", "marker-end", "marker-start", "href", "xlink:href",
]);
export function isSafeGeneratedSVG(svg) {
  if (typeof svg !== "string" || svg.length > 20000) return false;
  const trimmed = svg.trim();
  if (!/^<svg[\s>]/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) return false;
  if (/javascript:|data:|<!|<\?|&#x?0*(?:106|74|6a)/i.test(trimmed)) return false;
  const tagRe = /<\s*(\/?)\s*([A-Za-z][\w:.-]*)([^<>]*)>/g;
  const leftover = trimmed.replace(tagRe, "");
  if (leftover.includes("<")) return false; // a "<" the tag scanner could not account for
  let m;
  while ((m = tagRe.exec(trimmed))) {
    const [, closing, rawName, rawAttrs] = m;
    if (!SVG_TAGS.has(rawName.toLowerCase())) return false;
    if (closing) continue;
    const attrRe = /([^\s=/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let a;
    const rest = rawAttrs.replace(attrRe, (full, name, v1, v2) => {
      const n = name.toLowerCase(), v = (v1 ?? v2 ?? "").trim();
      if (!SVG_ATTRS.has(n)) { a = false; return ""; }
      if ((n === "href" || n === "xlink:href") && !v.startsWith("#")) { a = false; return ""; }
      if (n === "xmlns" || n === "xmlns:xlink") {
        if (v !== "http://www.w3.org/2000/svg" && v !== "http://www.w3.org/1999/xlink") a = false;
        return "";
      }
      if (/url\(\s*(?!#)/i.test(v) || /^\s*(?:https?:|\/\/)/i.test(v)) { a = false; return ""; }
      return "";
    });
    if (a === false) return false;
    if (rest.replace(/[\s/]/g, "")) return false; // unquoted or malformed attribute
  }
  return true;
}

/* ── quality gate (freehand AI drawings only; template drawings are correct by construction) ───────────── */

const SHAPE_RE = /<\s*(line|rect|circle|ellipse|polyline|polygon|path)\b/gi;

/** Reads a numeric attribute out of a tag's attribute text, or NaN. */
function attr(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
  return m ? parseFloat(m[1] ?? m[2]) : NaN;
}
function attrStr(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
  return m ? (m[1] ?? m[2]) : "";
}

/** Every <text> with an estimated bounding box. Width is a character-count estimate: good enough to catch collisions. */
export function svgTextBoxes(svg) {
  const out = [];
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let m;
  while ((m = re.exec(svg))) {
    const attrs = m[1];
    const content = m[2].replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
    if (!content) continue;
    const x = attr(attrs, "x"), y = attr(attrs, "y");
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue; // positioned by an ancestor transform: can't judge cheaply
    if (/transform\s*=/.test(attrs)) continue;               // rotated or moved labels are left alone
    const fs = Number.isFinite(attr(attrs, "font-size")) ? attr(attrs, "font-size") : 14;
    const w = content.length * fs * 0.56, h = fs * 1.05;
    const anchor = attrStr(attrs, "text-anchor") || "start";
    const x0 = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
    out.push({ text: content, x0, x1: x0 + w, y0: y - h * 0.8, y1: y + h * 0.2 });
  }
  return out;
}

/** The capital letters a description promises to label, e.g. "labelled A, B and C" -> ["A","B","C"]; "parts A to E" -> A..E. */
export function requiredLabels(description) {
  const text = String(description || "");
  const found = new Set();
  const re = /(?:label(?:l?ed)?|letters?|marked|parts?|points?|structures?)\s*:?\s*((?:\(?[A-Z]\)?(?:\s*(?:,|and|&|to|-|or)\s*)?){1,12})/g;
  let m;
  while ((m = re.exec(text))) {
    const toks = m[1].match(/[A-Z]|to|-/g) || [];
    for (let i = 0; i < toks.length; i++) {
      if (/^[A-Z]$/.test(toks[i])) {
        if ((toks[i + 1] === "to" || toks[i + 1] === "-") && /^[A-Z]$/.test(toks[i + 2] || "")) {
          for (let c = toks[i].charCodeAt(0); c <= toks[i + 2].charCodeAt(0) && c - toks[i].charCodeAt(0) < 12; c++) found.add(String.fromCharCode(c));
          i += 2;
        } else found.add(toks[i]);
      }
    }
  }
  return [...found].slice(0, 12);
}

/**
 * Is this freehand drawing good enough to print?
 * @returns {{ ok: boolean, problems: string[] }} problems are written for the MODEL (they are fed back on a retry)
 */
export function lintFigureSVG(svg, { labels = [] } = {}) {
  const problems = [];
  if (!isSafeGeneratedSVG(svg)) return { ok: false, problems: ["The SVG uses a tag, attribute or reference that is not allowed. Use only svg, g, defs, marker, line, rect, circle, ellipse, polyline, polygon, path, text, tspan and plain presentation attributes."] };
  if (/\bNaN\b|undefined|Infinity/.test(svg)) problems.push("The SVG contains NaN/undefined/Infinity coordinates. Use real numbers everywhere.");
  const vb = /viewBox\s*=\s*["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
  const W = vb ? parseFloat(vb[3]) : 400, H = vb ? parseFloat(vb[4]) : 260;
  const shapes = (svg.match(SHAPE_RE) || []).length;
  if (shapes < 4) problems.push("The drawing has too few shapes to be a usable diagram. Draw the actual objects, not just text.");

  // Coordinates inside a transformed group are local, so edge checks on them would be wrong: judge those only when nothing is transformed.
  const hasTransform = /transform\s*=/i.test(svg);
  const boxes = svgTextBoxes(svg);
  if (!hasTransform) boxes.forEach(b => {
    if (b.x0 < -2 || b.x1 > W + 2 || b.y0 < -2 || b.y1 > H + 2) problems.push(`The label "${b.text.slice(0, 24)}" runs outside the drawing area (viewBox ${W} x ${H}). Move it inside with a margin of at least 8.`);
  });
  for (let i = 0; i < boxes.length && problems.length < 8; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (ox > 1 && oy > 1 && (ox * oy) / Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)) > 0.25) {
        problems.push(`The labels "${a.text.slice(0, 16)}" and "${b.text.slice(0, 16)}" overlap. Spread them apart and join each to its part with a leader line.`);
      }
    }
  }
  const present = new Set(boxes.map(b => b.text));
  const missing = labels.filter(l => !present.has(l));
  if (missing.length) problems.push(`The label letter(s) ${missing.join(", ")} are missing. Every letter the description names must appear as its own <text>.`);

  // anything drawn well outside the page
  const re = /<\s*(circle|ellipse|rect|line)\b([^>]*)>/gi;
  let m, outside = 0;
  while ((m = re.exec(svg))) {
    const [, tag, a] = m, t = tag.toLowerCase();
    let xs = [], ys = [];
    if (t === "circle") { const cx = attr(a, "cx"), cy = attr(a, "cy"), r = attr(a, "r") || 0; xs = [cx - r, cx + r]; ys = [cy - r, cy + r]; }
    else if (t === "ellipse") { const cx = attr(a, "cx"), cy = attr(a, "cy"), rx = attr(a, "rx") || 0, ry = attr(a, "ry") || 0; xs = [cx - rx, cx + rx]; ys = [cy - ry, cy + ry]; }
    else if (t === "rect") { const x = attr(a, "x") || 0, y = attr(a, "y") || 0, w = attr(a, "width") || 0, h = attr(a, "height") || 0; xs = [x, x + w]; ys = [y, y + h]; }
    else { xs = [attr(a, "x1"), attr(a, "x2")]; ys = [attr(a, "y1"), attr(a, "y2")]; }
    if (xs.some(v => Number.isFinite(v) && (v < -10 || v > W + 10)) || ys.some(v => Number.isFinite(v) && (v < -10 || v > H + 10))) outside++;
  }
  // path data: judged only when every command is absolute (M L C Q S T Z), where numbers pair up as x, y
  if (!hasTransform) {
    const pre = /<\s*path\b([^>]*)>/gi;
    let pm;
    while ((pm = pre.exec(svg))) {
      const d = attrStr(pm[1], "d");
      if (!d || /[a-yA-Z]/.test(d.replace(/[MLCQSTZ]/g, "")) ) continue;
      const nums = (d.match(/-?\d*\.?\d+/g) || []).map(Number);
      for (let i = 0; i + 1 < nums.length; i += 2) {
        if (nums[i] < -10 || nums[i] > W + 10 || nums[i + 1] < -10 || nums[i + 1] > H + 10) { outside++; break; }
      }
    }
  }
  if (outside && !hasTransform) problems.push(`${outside} shape(s) are drawn outside the page (viewBox ${W} x ${H}). Keep everything inside it, centred, with a margin.`);
  return { ok: problems.length === 0, problems: problems.slice(0, 6) };
}
