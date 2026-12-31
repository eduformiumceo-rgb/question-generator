/**
 * CurriculumPicker - the first choice on the page: which curriculum does the school follow?
 *
 * Ghana (GES / NaCCA) is the default and keeps its own selectors; any other curriculum swaps in InternationalSelector, whose
 * classes and subjects come from that curriculum (the same lists the Timetable app uses). The current choice shows as one
 * row with its flag; "Change" opens a grid of flag cards (native radio buttons, so the keyboard and screen readers work).
 */
import { useId, useState } from "react";
import CardTitle from "./CardTitle.jsx";
import CurriculumFlag from "./CurriculumFlag.jsx";

export const GHANA = "ghana";
const OPTIONS = [
  { id: GHANA, label: "GES/NaCCA", sub: "BECE and WASSCE", flag: "gh" },
  { id: "general", label: "General", sub: "Your own syllabus", flag: "" },
];

const CSS = `
.qa-cur-now{display:flex;align-items:center;gap:12px;width:100%;min-height:56px;padding:8px 14px;border:1.5px solid var(--border-strong);border-radius:12px;background:var(--bg-card,transparent);color:var(--text-primary);font-family:inherit;text-align:left;cursor:pointer}
.qa-cur-now:focus-visible,.qa-cur-card input:focus-visible + .qa-cur-box{outline:2px solid var(--accent);outline-offset:2px}
.qa-cur-now .qa-cur-name{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.25}
.qa-cur-now .qa-cur-name strong{font-size:15px}
.qa-cur-now .qa-cur-name small{font-size:12.5px;color:var(--text-muted)}
.qa-cur-now .qa-cur-change{font-size:13px;font-weight:700;color:var(--accent-ink)}
.qa-cur-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;margin:14px 0 0;padding:0;border:0;min-width:0}
.qa-cur-grid legend{padding:0;margin-bottom:2px;font-size:13px;font-weight:700;color:var(--text-secondary)}
.qa-cur-card{position:relative;display:block;cursor:pointer}
.qa-cur-card input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
.qa-cur-box{display:flex;align-items:center;gap:10px;min-height:56px;padding:8px 12px;border:1.5px solid var(--border-strong);border-radius:12px;font-size:13.5px;font-weight:600;line-height:1.25;color:var(--text-secondary)}
.qa-cur-txt{display:flex;flex-direction:column;min-width:0}
.qa-cur-txt small{font-size:12px;font-weight:500;color:var(--text-muted)}
.qa-cur-card input:checked + .qa-cur-box{border-color:var(--accent);background:var(--accent-soft);color:var(--accent-ink)}
`;

export default function CurriculumPicker({ curriculumId, onChange, S, F }) {
  const [open, setOpen] = useState(false);
  const uid = useId();
  const current = OPTIONS.find(o => o.id === curriculumId) || OPTIONS[0];
  const pick = (id) => { onChange(id); setOpen(false); };
  return (
    <div style={S.card}>
      <style>{CSS}</style>
      <CardTitle F={F} mb={14} desc="Choose the curriculum your school follows. The classes and subjects below change to match it.">
        Your curriculum
      </CardTitle>
      <button type="button" className="qa-cur-now" aria-expanded={open} aria-controls={`${uid}-panel`} aria-label={`Curriculum: ${current.label}. ${open ? "Close the choices" : "Change curriculum"}`} onClick={() => setOpen(o => !o)} style={{ fontFamily: F }}>
        <CurriculumFlag code={current.flag} width={42} />
        <span className="qa-cur-name"><strong>{current.label}</strong>{current.sub && <small>{current.sub}</small>}</span>
        <span className="qa-cur-change" aria-hidden="true">{open ? "Close" : "Change"}</span>
      </button>
      {open && (
        <fieldset id={`${uid}-panel`} className="qa-cur-grid">
          <legend>Which curriculum? *</legend>
          {OPTIONS.map(o => (
            <label key={o.id} className="qa-cur-card">
              <input type="radio" name={`${uid}-curriculum`} value={o.id} checked={o.id === curriculumId} onChange={() => pick(o.id)} />
              <span className="qa-cur-box"><CurriculumFlag code={o.flag} width={36} /><span className="qa-cur-txt"><span>{o.label}</span>{o.sub && <small>{o.sub}</small>}</span></span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
