/**
 * curriculumProfiles.js - what a model must know to write an appropriate paper for an international curriculum.
 *
 * A subject list alone does not make a question suitable. A good paper also depends on the learners' age, the qualification
 * route and its grade scale, the board's command words, British or American spelling and units, and how that board builds a
 * paper. This module turns a VALIDATED selection (see internationalCurricula.js) plus the subject into one prompt block.
 *
 *   curriculumContext(sel)            the short phrases the prompt uses in place of "a GES (Ghana) school"
 *   curriculumPromptBlock(sel, subj)  the full CURRICULUM PROFILE block ("" when the selection is not valid)
 *   subjectHint(subject)              subject-specific advice (maths shows working, languages use unseen passages, ...)
 *
 * Wording note: these profiles say a paper is "aligned to" a curriculum. They never ask for, and the block forbids,
 * copying published papers or mark schemes; questions are written fresh "in the style of" the curriculum.
 * Pure functions: mirrored to functions/_shared/ so the server builds the block from a re-validated selection.
 */
import { validateSelection } from "./internationalCurricula.js";

/** How a paper is pitched at each band. */
export const BAND_GUIDE = {
  early: "Learners are about 3 to 5 years old and do not sit written examinations. Write short, concrete, play-based tasks a teacher can read aloud or use during observation (match, circle, count to 10, name the object, finish the pattern). One simple instruction per item, no reading-heavy stems; where options are needed describe the picture in brackets. Keep the tone warm and encouraging.",
  primary: "Learners are about 5 to 11 years old. Use simple, concrete language and familiar everyday contexts, one idea per question, and a reading level suited to the year. Favour multiple choice (3 or 4 options), short answers and simple structured items. Questions should build confidence, not trick the learner.",
  lowerSecondary: "Learners are about 11 to 14 years old. Mix multiple choice with short structured questions, moving from recall to application. Include some interpretation of a diagram, table or short text. Use clear academic vocabulary that is appropriate for the year, and avoid A-Level or Diploma depth.",
  upperSecondary: "Learners are about 14 to 16 years old and are preparing for an external qualification. Write exam-style items: multi-part structured questions, calculations that need working and units, data and graph interpretation, and a few extended responses that use the board's command words. Balance recall (knowledge), application and analysis or evaluation.",
  advanced: "Learners are about 16 to 18 years old (AS and A Level, or the IB Diploma). Write demanding items: multi-step problems, extended reasoning, evaluation and justification, precise technical vocabulary, and mark allocations that reward method and reasoning, not only final answers.",
};

const BRIT = "British English spelling (colour, metre, programme, analyse)";
const US = "American English spelling (color, meter, program, analyze)";

/** Per curriculum: spelling, units, grades and command words, and how that board builds papers. */
export const PROFILES = {
  cambridge: {
    spelling: BRIT, units: "SI units",
    grades: { primary: "Cambridge Primary Checkpoint scores", lowerSecondary: "Cambridge Lower Secondary Checkpoint scores", upperSecondary: "IGCSE grades A* to G (9 to 1 in some subjects)", advanced: "AS and A Level grades A* to E" },
    commandWords: "State, Define, Name, Describe, Explain, Suggest, Calculate, Determine, Outline, Compare, Discuss, Evaluate. Use them as Cambridge does: State and Name need a brief answer; Describe says what happens; Explain gives reasons; Suggest applies knowledge to an unfamiliar situation.",
    paper: "Cambridge-style assessment mixes multiple-choice items (four options, A to D), structured questions with several parts, and for sciences items on practical skills. Assess knowledge and understanding, application, and analysis or evaluation.",
  },
  edexcel: {
    spelling: BRIT, units: "SI units",
    grades: { primary: "Pearson iPrimary progress scores", lowerSecondary: "Pearson iLowerSecondary progress scores", upperSecondary: "International GCSE grades 9 to 1", advanced: "International Advanced Level grades A* to E" },
    commandWords: "Give, State, Name, Describe, Explain, Calculate, Compare, Justify, Evaluate, Discuss, and the Pearson stems 'Show that...' and 'Complete...'.",
    paper: "Pearson Edexcel-style papers use structured questions that build in difficulty within each question, with multiple-choice items in the sciences, and extended-response questions at the end of a paper. Each question's marks add up clearly across its parts.",
  },
  oxford: {
    spelling: BRIT, units: "SI units",
    grades: { primary: "Oxford International primary progress levels", lowerSecondary: "Oxford International lower secondary progress levels", upperSecondary: "International GCSE grades 9 to 1", advanced: "International AS and A Level grades A* to E" },
    commandWords: "State, Give, Name, Describe, Explain, Calculate, Compare, Evaluate, Discuss, Justify, using each command word precisely.",
    paper: "Oxford International (OxfordAQA-style) papers are built from short and structured questions that test knowledge, application and analysis, with questions set in clear, accessible language that learners of English as an additional language can follow.",
  },
  american: {
    spelling: US, units: "US customary units where natural, otherwise metric (SI); say which is used",
    grades: { primary: "letter grades A to F and standards-based levels", lowerSecondary: "letter grades A to F and standards-based levels", upperSecondary: "letter grades A to F and a 4.0 grade-point scale" },
    commandWords: "Identify, Compute, Solve, Explain, Justify, Compare, Analyze, Cite evidence, Evaluate.",
    paper: "American classroom assessment is standards-based and aligned to the Common Core State Standards for English Language Arts and Mathematics (and the Next Generation Science Standards in science). Use multiple choice with four options (A to D), occasional 'select all that apply' items, short constructed responses and extended responses marked with a rubric. Marks are called points.",
  },
  ib: {
    spelling: BRIT, units: "SI units",
    grades: { primary: "no formal grades (PYP is assessed through inquiry and reflection)", lowerSecondary: "MYP criteria A to D, each marked 1 to 8", advanced: "IB Diploma grades 1 to 7 (HL and SL)" },
    commandWords: "Define, Describe, Distinguish, Explain, Outline, Calculate, Compare, Discuss, Analyse, Evaluate, Justify, Suggest. Use the IB command-term meanings: Define is a precise meaning, Outline is a brief account, Discuss weighs several views, Evaluate makes a judgement.",
    paper: "IB assessment is concept-driven and inquiry-based, with attention to international-mindedness and approaches to learning. PYP tasks are transdisciplinary and formative (no formal exam). MYP tasks are criterion-referenced and set in a real-world context. Diploma papers combine multiple-choice, structured and extended-response items at standard or higher level.",
  },
  montessori: {
    spelling: BRIT, units: "SI units",
    grades: { early: "no grades (observation-based)", primary: "descriptive progress notes, not ranking", lowerSecondary: "GES-aligned Junior High School assessment" },
    commandWords: "Show, Tell, Match, Sort, Build, Describe what you did, Explain how you know.",
    paper: "Montessori assessment is child-centred, concrete and formative, so keep any written check gentle, hands-on and free of trick questions, and prefer items that ask the learner to show or explain understanding. For Junior High School the work is aligned to the Ghana JHS curriculum and the BECE pathway.",
  },
};

/** Subject-specific advice, first match wins. */
const SUBJECT_HINTS = [
  [/math|algebra|geometry|calculus|statistic|numeracy|arithmetic/i, "Mathematics: show the working that earns marks, state required accuracy (e.g. 3 significant figures), give units, and mix routine items with problem-solving."],
  [/physics|chemistry|biology|science|combined|earth|environmental/i, "Science: use SI units and correct symbols, include data, graph or apparatus-based items, and test practical skills (variables, fair tests, accuracy, safety) as well as theory."],
  [/literature/i, "Literature: base questions on short extracts you write yourself or on clearly public-domain text. Never reproduce copyrighted extracts."],
  [/english|language arts|\bela\b|literacy|homeroom|first language|communication/i, "Language: include a short unseen passage that you invent (about the length suited to the year) with comprehension and language-use questions. Never reproduce copyrighted text."],
  [/french|spanish|german|arabic|chinese|portuguese|language acquisition|additional language|foreign/i, "Modern language: write items in the target language at a level suited to the year, with brief instructions in English where helpful; keep vocabulary within the level."],
  [/business|economics|accounting|commerce|enterprise|finance/i, "Business and economics: use short invented case studies with realistic figures and ask for calculations, explanation and judgement."],
  [/history|geography|social|individuals|humanities|global perspectives|citizenship/i, "Humanities: use source-based or data-based stems; keep every factual claim accurate and widely agreed."],
  [/computer|ict|computing|digital|technology|coding/i, "Computing: include algorithm or pseudocode reading and writing, and spreadsheet or database reasoning where relevant."],
  [/art|music|drama|design|physical education|\bpe\b|health|sport/i, "Creative and practical subjects: set written questions on knowledge, vocabulary, technique and appreciation that can be answered on paper."],
];
export function subjectHint(subject) {
  const s = String(subject || "");
  const hit = SUBJECT_HINTS.find(([re]) => re.test(s));
  return hit ? hit[1] : "";
}

/** Short phrases the prompt uses instead of "a Ghana Education Service school". null when the selection is invalid. */
export function curriculumContext(sel) {
  const v = validateSelection(sel);
  if (!v.ok) return null;
  if (v.id === "general") return { schoolPhrase: "a school", curriculumLine: "General (the teacher's own syllabus)", markingHeader: "standard examiner convention" };
  return {
    schoolPhrase: `${/^[aeiou]/i.test(v.curriculumLabel) ? "an" : "a"} ${v.curriculumLabel} school`,
    curriculumLine: `${v.curriculumLabel} (${v.levelLabel}), ${v.year}`,
    markingHeader: "examiner convention for this curriculum",
  };
}

/** The full CURRICULUM PROFILE block, built only from a validated selection. */
export function curriculumPromptBlock(sel, subject) {
  const v = validateSelection(sel);
  if (!v.ok) return "";
  if (v.id === "general") {
    const h = subjectHint(subject);
    return `
CURRICULUM PROFILE (follow strictly: this paper is NOT for the Ghana GES curriculum)
- Pitch: ${BAND_GUIDE[v.band]}
- Language: British English spelling unless the syllabus uses American spelling. Units: metric unless the syllabus says otherwise.
- Set questions only on the topics and syllabus the teacher supplied. Do not name an exam board or copy published papers.${h ? `\n- Subject advice: ${h}` : ""}`;
  }
  const p = PROFILES[v.id];
  if (!p) return "";
  const grade = p.grades[v.band] || "the grading used by this curriculum";
  const hint = subjectHint(subject);
  return `
CURRICULUM PROFILE (follow strictly: this paper is for ${v.curriculumLabel}, not for the Ghana GES curriculum)
- Curriculum and level: ${v.curriculumLabel}, ${v.levelLabel}. Year group: ${v.year}.
- Pitch: ${BAND_GUIDE[v.band]}
- Qualification route and grading: ${grade}.
- Language: ${p.spelling}. Units: ${p.units}.
- Command words: ${p.commandWords}
- How this curriculum builds assessments: ${p.paper}${v.band === "early" || v.id === "montessori" ? "" : "\n- Show a balance of difficulty across the paper: some accessible items, most at the expected level, a few stretching items."}${hint ? `\n- Subject advice: ${hint}` : ""}
- Originality: write NEW questions in the style of this curriculum. Never copy or closely paraphrase any published past paper, textbook or mark scheme, and do not name an exam board inside a question.
- Context: use contexts that learners anywhere will recognise; a West African or Ghanaian setting is fine where it helps, but do not assume Ghanaian curriculum content.
- Stay strictly within the year group above and the topics listed. Do not set content from a later year.`;
}
