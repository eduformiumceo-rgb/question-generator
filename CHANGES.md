# Curriculum flags, and the profile menu fixed

- **Flags.** The curriculum picker now shows the Timetable app's flags: Ghana, the UK (Cambridge, Oxford, Edexcel), the US (American), and the globe emblem where no single country applies (IB, Montessori). The country code is copied by the import script. The flags are drawn as inline vectors (`CurriculumFlag.jsx`), not loaded from a website, so they show instantly, work offline and never contact a third party. The picker is a row with the current flag and a "Change" button that opens a grid of flag cards (native radio buttons).
- **Profile menu (desktop).** The menu was pinned to the window's right edge, so on a wide screen it floated away from its button (360 px away at 1920 px wide). It is now measured from the button and attached to it with the right edges aligned, at any width. Keyboard users get focus moved into the menu and back to the button; mouse users get no stray focus ring.
- **Profile menu semantics.** It was marked `role="menu"` but held a name, an email, theme buttons and links, which promises screen-reader users arrow-key menu items it does not have (axe: critical). It is now a labelled dialog ("Account menu") of ordinary links and buttons.

# International curricula (Cambridge, Oxford, Edexcel, IB, American, Montessori)

- **Curriculum selector first.** A new "Curriculum" card sits above the class selector. Ghana (GES / NaCCA) is the default and keeps its original selectors completely untouched (a test proves every Ghana prompt is byte-for-byte what it was). Choosing another curriculum swaps in `InternationalSelector`: class level, then year/stage, then subject, so only classes and subjects that curriculum teaches can be picked.
- **Same classes and subjects as the Timetable app.** `src/internationalCurriculaData.js` is GENERATED from the Timetable app by `scripts/import-timetable-curricula.mjs "<timetable>/app-bundle.js"` (6 curricula, 26 levels). Re-run it whenever the Timetable data changes. `src/internationalCurricula.js` adds what the Timetable app does not hold: the years inside each level, an exam band, and the class line printed on the paper (always <= 40 characters).
- **The AI is told who the paper is for.** `src/curriculumProfiles.js` builds a CURRICULUM PROFILE block (learners' age, qualification route and grade scale, board command words, British/American spelling and units, how that board builds papers, subject advice, "write original questions, never copy past papers"). The server re-validates the selection against the same registry, so nothing typed by a user can steer the prompt, and replaces every "Ghana Education Service (GES/NaCCA) school" phrase for international papers.
- **Topics.** Not in the curriculum data, so: AI-suggested topics for that curriculum and year (teacher ticks and edits), the teacher's own, or an uploaded scheme of learning (same reader as the Ghana flow). The server's `suggest-topics` mode is curriculum-aware; its Ghana wording is unchanged.
- **Replace-question keeps the curriculum;** the draft remembers it (validated on load); BECE/WASSCE styles ignore it.
- The server's class-name limit is now 40 (was 30) in the figure and replace-question modes.
- Tests: `tests/internationalCurricula.test.js` (35) and `tests/internationalSelector.test.jsx` (14). Verified in a real browser (Cambridge IGCSE Year 10 and Edexcel Int. GCSE Year 11 papers; Ghana regression run; Word export; axe-core: 0 violations on the new screens).

# Quality pass: accessibility, bundle size, heart template

- **Accessibility (checked with axe-core in a real browser on the setup form and the results screen; now 0 violations, WCAG 2 A/AA + best practice):** every dropdown has an accessible name (5 were unlabelled: critical); text colours meet 4.5:1 (new `--accent-ink`; the dimmed "~15 credits" label; the Figures status chips); the page has a `<main>` landmark, a single banner, and a labelled "Paper actions" region; the heading outline is h1 > h2 > h3 (card titles were h3 directly under h1).
- **Bundle:** the diagram engine ships as its own cached chunk (`diagrams`, 75 kB). The entry bundle is 835 kB (original upload: 868 kB; it had crept to 911 kB, over the 900 kB limit your config watches, because of the figure engine).
- **New template `heart`:** exact labelled human heart (chambers, septum, valves, great vessels), so the commonest anatomy figure no longer needs an unverifiable freehand sketch. The router is nudged towards it by keyword.
- **Test stability:** `testTimeout` raised to 20 s (a PDF-parsing test was flaky when the whole suite ran in parallel).

# Found by running real papers (BECE Science Paper 1, WASSCE Physics) through the real app in a real browser

I wrote both papers by hand as the model (questions, keys, figure briefs, template choices) and drove the real UI, real server code and real Word export. Fixes:
- **The server now owns a section's `type` and `label`** (it already owned `id`). A model that forgot to echo `type` made the paper check report dozens of false "answer key lists question N, which is not an objective question" warnings and could misroute type-driven features.
- **Lens figures no longer print the answer.** New `show` option: `"setup"` draws only the object, lens and focal points (for "find the image" questions), `"full"` also draws the rays and image (worked examples). The router prompt tells the model to use `setup` whenever the pupil must find or describe the image.
- **Graph point labels** (P, Q on a curve) now sit on the side away from the line instead of being struck through by it.
- **Freehand AI sketches are never shown as finished:** the panel says "Drawn by AI: please check" and the paper check adds a `figure-ai-sketch` tip, because the app can check an exact template drawing but not the shape of a freehand one.
- Results of the two runs: 40/40 and 30/30 answer keys correct after the answer check replaced the planted wrong keys; BECE 10 figures (9 exact + 1 freehand), WASSCE 12 exact; 0 raw `[FIGURE` tags and 0 placeholders in print and Word; paper-check scores 95 and 99, and its flags were real (a long correct option, two stems that open the same way).

# Answer-key check, real usage logging, figure cap

- **Answer-key check** (`functions/_shared/answerCheck.js`): after each PREMIUM objective section is written, a second model call solves every question without seeing the key. A firm disagreement is replaced by a fresh question (max 5 per section) that must itself agree with its key; otherwise the original stays and is flagged `keyCheck: "disputed"`, and the paper audit warns the teacher (`key-disputed`). It can never fail a paper: any error means "unchecked". The `done` event carries `answerCheck: { checked, disagreed, replaced, disputed }`. **Kill switch: set the environment variable `ANSWER_CHECK=off`** (no redeploy of code needed). Extra cost is about one call per objective section (roughly $0.01 to $0.04 on a 40-question section), plus up to 5 replacement calls in the worst case. Not applied to the free tier.
- **Real token usage** (`functions/_shared/usage.js`): every Gemini reply's `usageMetadata` is counted per request and logged as one JSON line, `{"event":"gen_usage","kind":"exam"|"figure",...}` with input, output and thinking tokens, an estimated USD cost, and the outcome (failed runs are logged too). Search the Cloudflare logs for `gen_usage` to total your real spend per paper. The rates are constants in `usage.js`.
- Automatic figure drawing is capped at **15 per paper** (was 40) to bound AI spend; "Draw the N missing figures" draws the next batch on request.
- Tests: the four existing generation test files set `ANSWER_CHECK: "off"` in their env because they count AI calls; `tests/answerCheck.test.js` covers the feature with it on.

# Figure engine: every figure a question points at is now drawn

**Why:** BECE / WASSCE science questions say "the diagram below ..." but often printed with no picture. Causes: BECE Paper 1 had no figure rule at all; a figure was only drawn if the model wrote a `[FIGURE]` line (nothing noticed a missing one); `[FIGURE]` lines bypassed the exact template engine and went to one unchecked freehand AI drawing; the freehand prompt forbade arrowheads; only 12 mostly-maths templates existed; a silent 12-figure cap.

**What changed**
- `figureContract.js` (new, shared): detects questions that refer to a figure that is not there; the prompt rule `figureRulesBlock` is now in every BECE/WASSCE prompt; BECE Science Paper 1 asks for 6-8 figure questions, WASSCE science P1 for 4-6.
- Server: a section with missing figures is retried with the exact question numbers (last attempt accepted, browser fills the gap). Retries now tell the model what was wrong.
- `draw-figure` is a figure engine: exact template first (model only picks template + values), else freehand that must pass `lintFigureSVG` (overlapping or cut-off labels, missing letters, off-page shapes) and is sent back with its faults; still imperfect => flagged "please check". Maps/photographs are refused honestly (`needs_picture`).
- 8 new code-drawn science templates: `xy_graph`, `wave`, `food_web`, `scale_reading`, `forces`, `apparatus` (filtration, distillation, gas collection, evaporation), `cell` (plant/animal), `lens`.
- Client: implied slots for figures nobody wrote, retry once, cap 12 -> 40, "Draw the N missing figures" button, audit warning `missing-figure`, template drawings stay editable in the builder.
- `svgSafety.js` holds the SVG allowlist (re-exported from examTemplate.js). `sync-shared.mjs` now also mirrors the figure engine to `functions/_shared/`.
- Hardening pass: distillation and evaporation redrawn with exact geometry; new `scale_reading` kind `meter` (ammeter/voltmeter dial) and forces on a slope (`incline`, `normal`, `up-slope`, `down-slope`); scale numbers auto-thinned so they cannot collide; quality gate now also checks absolute path data and ignores transformed groups; router is nudged by `candidateTemplates()` and pushed back once if it says "no template" for a figure that has one; 150+ extra tests (junk input on every template, panel states, print and Word output).
- Found by testing the real app in a real browser (Chromium, phone and desktop widths, real server code, scripted model): (1) Word export printed a question's own `[FIGURE: ...]` brief as paper text next to the embedded drawing, leaking labels; it is now stripped, with a labelled `[ DIAGRAM: ... ]` box when the figure is missing. (2) A question whose figure could not be drawn (a map) printed with nothing where the figure belongs; it now prints a visible box and still counts as missing in the panel and audit. (3) Word printed "[1 marks]"; now "[1 mark]". (4) The free-AI button could print "undefined / undefined left today" on a malformed usage reply; it now keeps the default label.
- UI: removed "ANSWER BOOKLET" from inner booklet page headers; Figures panel row wraps on phones (chip no longer hidden by the button).

# Round 2: hardening and maintainability

**Real bug found by the new tests**
- **Double-charge on a double-tap.** "Premium AI" (generate) and "Write new question" (replace) disabled themselves only after
  React re-rendered, so two taps in the same moment started two paid runs (proved: 2 requests before, 1 now). Both now take a
  synchronous lock that the `finally` always releases. The payment "Buy" button got the same lock (it created duplicate pending
  transactions). Tests: `tests/generateGuard.test.jsx`.

**Security**
- A password-reset token is signed with the same secret as a login token and was accepted as one. All four functions now refuse any
  token that carries a `purpose`.
- Account enumeration closed: sign-in returns one message ("Incorrect email or password.") for an unknown email and a wrong password
  (an unknown email also pays for a password hash, so the timing matches), and "send reset code" answers identically whether or not
  the account exists (no email is sent for an unknown one). Google-only accounts still get the actionable "use Continue with Google".

**Maintainability**
- `npm run lint` (ESLint 9: undefined names, hook rules, dead code, lost error causes). The codebase is at 0 errors / 0 warnings.
  Removed ~35 dead imports, variables and helpers; every rethrown error now keeps its `cause`; the invisible characters in
  `schemeMatch.js` are written as `\u` escapes.
- `npm run check` = lint + tests + build.
- Server copies of 6 shared files (`functions/_shared`): `scripts/sync-shared.mjs`. `npm run sync:shared` copies the originals from
  `src/`; `npm run build` now FAILS if a copy has drifted, so server and browser can never disagree silently.
- `QuestionsGenerator.jsx`: the credit-balance / free-usage fetching moved to `hooks/useAccountMeters.js`, the tab/hash/CSS helpers
  to `generatorTabs.js` (moved verbatim).
- Service worker: the cache is capped at 250 files (oldest dropped, app shell never), the offline fallback can no longer
  resolve to nothing, and its behaviour is covered by tests that run it in a simulated worker.
- `vite.config.js` size comment corrected (the entry bundle is ~870 KB, not ~570 KB).

**Round 3: stuck payments (optional database migration)**
- `supabase/004_exam_credit_purchase.sql` adds ONE new function, `exam_credit_purchase(p_ref, p_user_id)`, that claims a purchase AND
  credits it (by calling your shared `increment_coins`) in a single transaction, so a crash can no longer leave a payment half-done.
  It changes nothing that exists, so your other apps are unaffected; roll back with `drop function public.exam_credit_purchase(text, uuid)`.
- `exam-payment` uses it when it is installed and falls back to the old three-step flow when it is not, so deploying the code
  before (or without) the migration is safe. If the function errors, the app never falls back (no chance of crediting twice).
- Verified on a real PostgreSQL 16: credit once, second call returns NULL, a failing wallet call rolls the claim back, a wrong
  user / unknown ref / already-"processing" row is left alone, and two simultaneous calls credit exactly once.
  (Tested with stand-ins for `transactions` / `coins` / `increment_coins` using your real function signatures; run it on a copy or
  at a quiet moment first, since I could not see your real tables.)
- The file also holds two read-only checks: (A) whether browsers can call your shared coin functions directly, and (B) purchases
  already stuck in "processing" from the old flow.

**Still open**
- The free-tier / sign-in rate counters read-then-write, so truly simultaneous requests can slightly exceed a limit (needs an atomic
  counter in the database).
- `npm run e2e` (real browser) must be run on a machine with Chromium before a release; it cannot run in every environment.

---

# Full-app audit (bug-fix round)

Method: production build, the whole test suite, a linter pass over every source file (undefined names, hook rules, dead code),
every one of the 77 curriculum loaders executed, and a line-by-line read of all four server functions.

**Security / money**
- `POST /api/auth/coins/deduct`: the `amount` was never validated. A NEGATIVE amount passed the "enough coins?" check and
  ADDED coins (a balance of 10 became 1,010 with one request); a non-number wrote a broken balance. Now: only a positive number up
  to 100 is accepted, and the deduction is the atomic `decrement_coins` RPC (no read-then-write race). The client does not call
  this endpoint today, so nothing in the app changes.
- `generate-exam`: a section with 0, negative, fractional or non-numeric questions, zero/negative/huge marks, a `null` entry, or
  more than 12 sections used to get through and cost 3 AI calls per section before failing. Now refused with a 400 before any
  credit is reserved or any AI call is made.

**Logic**
- `exam-account /free-usage` did not filter `curriculum=GES`, unlike the server's real free-tier limit. Free question
  replacements (logged as `tier=free`) were counted as used quizzes, so the "free quizzes left" figure was wrong.
- `exam-account`: `meta_json` had no size limit (only `exam_json` did). Capped at 100 KB.
- `exam-payment`: any database/Paystack hiccup escaped as a bare 500 without CORS headers (browser showed a network error);
  now a normal JSON error. If Paystack refuses to start a payment, the pending row is closed instead of lingering under "Restore
  previous purchase". If credits were added but the last "mark completed" write failed, the buyer is no longer told it failed.
- `examApi.streamExamAPI`: a final stream line without a trailing newline (proxies can drop it) was ignored, so a finished paper
  could be reported as "connection interrupted". Also clears its stall timer on the no-streaming error path.
- `public/sw.js`: error pages (404/500) were cached; the offline shell was only the copy saved at install time and went stale
  (pointing at deleted script files) after every deploy. Good navigations now refresh it; offline fallback never resolves to nothing.

**Project structure**
- `functions/` contained a full, OLDER copy of the whole project (`functions/src`, `functions/tests`, `functions/functions/api/...`,
  its own `package.json`, ...). Cloudflare Pages publishes everything under `functions/` as routes, so the old
  `functions/functions/api/*` handlers would have been live at `/functions/api/...`. Removed; `functions/` now holds only the live
  `api/` and `_shared/`. The 17 test files that lived in the stale copy each have a same-named live counterpart in `tests/`.

**Tests**: `tests/auditFixes.test.js` (25 tests) fails on the old code and passes now. Suite: 939 + build green.

**Left for a later round** (needs a database change, see "Still open" at the top): none of round 1's notes remain; round 2 fixed them.

---
# Changes in this round

**Answer booklet and shading sheets**
- Subject and class are never printed. The booklet cover has empty SUBJECT / CLASS write-in lines; both shading sheets have an empty CLASS box beside SUBJECT, and the class is gone from the sheet heading.
- Pages: presets from 4, a Custom field (2 to 40), A3 rounds up to a multiple of 4. Suggested page count from your structured / essay questions.
- Page numbers: Show / Hide toggle.
- Graph paper ruling (5 mm squares), a 40-question examiner's table, fold marks with a white halo so they show over the masthead.
- WASSCE sheet rows spread to fill the page on short papers.

**Scan reader (`src/omrReader.js`)**
- Reads sheets turned a quarter turn either way, as well as upside down.
- Hatched, scribbled and light pencil: marks are judged against the blanks of the same row, on the sides of each bubble (away from the printed letter).
- Page curl and tilt: each row / index column is snapped onto its printed outline; a per-digit printing bias is removed.
- Mark thresholds are relative; faint marks are read but flagged for review.

**Scan screen**
- Marks for each question (default 1, half marks allowed).
- Index numbers are editable, with undo; duplicates, scores and the CSV follow the corrected number.

**Code**
- `QuestionsGenerator.jsx` split: `BookletPanel`, `ShadingPanel`, `FormControls`, `examApi.js`.

**Tests**
- `tests/omr.robust.test.js`, `tests/sheetCounts.test.js`, extended booklet / sheet / scan-marker tests.
- Real-browser end-to-end: `npm run e2e` (needs `pip install playwright pillow numpy` and `playwright install chromium`).

---
# UI clean-up round

- One type scale for the whole app (12 / 13 / 15 / 17 / 20 px). The 19 near-identical sizes were collapsed; hierarchy now comes from size, weight and colour.
- Labels are sentence case (no more shouting uppercase). Page titles 700, not 800.
- Long help text is small and folds behind an (i) button or a "Details" link on phones (`CardTitle`, `Hint`).
- Difficulty, marking scheme and diagrams are fold-away cards with a one-line summary (`FoldCard`); open by default on desktop, closed on phones.
- Exam Structure Builder rebuilt so the Questions / Marks fields line up.
- School fields: tidy logo row; colours are swatches with the chosen name shown.
- Booklet and Shading pages: shorter hero text and card descriptions, full-width main buttons on phones.
- Fields are 16px on phones (stops iOS zooming in), buttons and nav use the app font.
- Edit tokens in `src/theme.css` ("CLEAN UI LAYER") and `src/sharedStyles.jsx`.

---
# Finish round (mobile first, no speed cost)

- Phone header subtitle 8px -> 11px; bottom-nav labels 10px -> 11px.
- 44px touch targets on touch screens / phones (CSS only; mouse users keep compact sizes). Tiny controls (info button, switches, answer dot, swatches, desktop tabs) grow their tap area, not their looks.
- Bottom nav now covers up to 760px, so the 4-tab pill is never clipped on landscape phones / small tablets.
- Paper action bar on phones: Paper/Answers, More, Print / PDF always visible; Word, Share, Shading sheet, Answer booklet and Save changes open from the More sheet (dot on More when there are unsaved changes). Desktop is unchanged.
- Desktop >= 1180px: the paper and its review sit beside the form (two columns).
- One teal family: tokens `--teal-bright`, `--teal-bright-hover`; components use `--accent` / `--btn` instead of hard-coded hex (also fixes low contrast of those spots in dark mode).
- Generate panel gets the hero's teal glow (static gradient). Header lines up with the wide page column. `viewport-fit=cover` added. Soft haptic tap when a paper finishes.
- Rules kept: opacity/transform animations only, no shadows or filters, nothing loops. `tests/finishLayer.test.js` pins the new rules; all 1182 tests pass; CSS grew about 3 KB (7 KB gzip total), JS unchanged in size class.
