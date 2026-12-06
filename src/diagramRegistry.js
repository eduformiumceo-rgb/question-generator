/**
 * diagramRegistry.js - the single list of drawable diagram templates, plus
 * the safe entry points the rest of the app uses.
 */
import { _templatesPart1 } from "./diagramTemplates.js";
import { _templatesGeometry } from "./diagramTemplatesGeometry.js";
import { _templatesMisc } from "./diagramTemplatesMisc.js";
import { _templatesScience } from "./diagramTemplatesScience.js";

export const DIAGRAM_TEMPLATES = [..._templatesPart1, ..._templatesGeometry, ..._templatesMisc, ..._templatesScience];
export const templateById = (id) => DIAGRAM_TEMPLATES.find(t => t.id === id) || null;

/**
 * Draw a template. Never throws: bad or incomplete params simply return null,
 * and the caller falls back to the text placeholder.
 * @returns {{ svg: string, params: object } | null} params are the normalised ones
 */
export function renderDiagramTemplate(id, rawParams) {
  const t = templateById(id);
  if (!t) return null;
  try {
    const params = t.normalize(rawParams && typeof rawParams === "object" ? rawParams : {});
    if (!params) return null;
    const svg = t.render(params);
    return svg ? { svg, params } : null;
  } catch {
    return null;
  }
}

/** The AI is told exactly which templates exist and what JSON each takes. */
export function describeTemplatesForPrompt() {
  return DIAGRAM_TEMPLATES.map(t => `  - "${t.id}" (${t.label}; ${t.subjects}) e.g. ${JSON.stringify(t.example)}${t.promptNote ? `  NOTE: ${t.promptNote}` : ""}`).join("\n");
}

/** The paragraph added to the AI prompt whenever diagrams are allowed. Mirrored to functions/_shared/diagramGuide.js (see tests/promptSync.test.js). */
export function diagramGuideText() {
  return `DIAGRAM TEMPLATES (figures are drawn by code, never by you - do NOT write SVG)
When a question needs a figure that one of these templates can draw exactly, set "generatable": true, "template": the template id, and "params": the JSON that template takes. Use only real numbers and labels, and make sure the question text and the figure agree (same lengths, angles, names and values). Never write in the question text a value that the pupils are meant to find from the figure. For anything a template cannot draw, set "generatable": false, "template": null, "params": null and describe the figure completely in "description" (every object, number, unit and label letter); the app draws it afterwards. A question must never say "the diagram below" without a figure: set "needed": true with a description.
Templates, each with an example of its params:
${describeTemplatesForPrompt()}
For a right-angled triangle, "sideLengths" lists BC, CA, AB and the side opposite the right angle must be the longest (the hypotenuse).`;
}

/**
 * Which templates probably fit a figure description. Used by the server to push back ONCE when the model says "no template fits"
 * for something that plainly has one (a food chain, a thermometer reading), so a good exact drawing is not lost to freehand.
 */
const KEYWORDS = {
  xy_graph: /velocity|speed[- ]time|distance[- ]time|time graph|heating curve|cooling curve|hooke|extension|solubility curve|ohm'?s law|against time|temperature[^.]{0,30}time/i,
  wave: /\bwaves?\b|wavelength|amplitude|crest|trough/i,
  food_web: /food (?:web|chain)|feeding relationship|energy flow|producer[^.]{0,40}consumer/i,
  scale_reading: /measuring cylinder|thermometer|\bruler\b|ammeter|voltmeter|meter reading|dial|reading (?:on|of) the|volume of liquid|length of the (?:pencil|object|rod)/i,
  forces: /\bforces?\b[^.]{0,30}(?:act|on)|friction|resultant force|inclined plane|\bslope\b|balanced forces|weight and (?:the )?(?:normal|reaction)/i,
  apparatus: /filtration|filter paper|\bfunnel\b|distillation|condenser|collect(?:ing|ed)?[^.]{0,30}gas|over water|evaporat|separating (?:a )?mixture|set-?up/i,
  heart: /\bheart\b|atrium|atria|ventricle|aorta|vena cava|pulmonary/i,
  cell: /plant cell|animal cell|\bcell\b[^.]{0,40}(?:nucleus|organelle|wall|vacuole)|nucleus|chloroplast|mitochondri/i,
  lens: /\blens\b|focal (?:length|point)|ray diagram|real image|virtual image/i,
  circuit: /circuit|battery|resistor|\bbulbs?\b|series|parallel/i,
  bar_chart: /bar chart|bar graph/i,
  pie_chart: /pie chart/i,
  venn_diagram: /venn/i,
  number_line: /number line/i,
};
export function candidateTemplates(text) {
  const t = String(text || "");
  return Object.entries(KEYWORDS).filter(([, re]) => re.test(t)).map(([id]) => id).slice(0, 3);
}
