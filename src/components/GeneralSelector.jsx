/**
 * GeneralSelector - for any school outside GES/NaCCA. The teacher types the class and subject, confirms the age the app
 * read from the class name, and uploads or pastes their own scheme of learning, syllabus or topic list.
 */
import { useId, useState } from "react";
import CardTitle from "./CardTitle.jsx";
import { guessBand } from "../internationalCurricula.js";
import { readSchemeFile, SchemeReadError, SCHEME_ACCEPT } from "../schemeReader.js";
import { condenseSchemeText } from "../schemeMatch.js";
import { MAX_SYLLABUS_CHARS } from "../moderation.js";

const AGES = [["early", "3 to 5"], ["primary", "5 to 11"], ["lowerSecondary", "11 to 14"], ["upperSecondary", "14 to 16"], ["advanced", "16 to 18"]];
const SUBJECTS = ["Mathematics", "English Language", "Science", "Biology", "Chemistry", "Physics", "History", "Geography", "Computing", "French", "Economics"];

export default function GeneralSelector({ className, setClassName, curriculum, setCurriculum, subject, setSubject, pastedSyllabus, setPastedSyllabus, S, F }) {
  const uid = useId();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const setBand = (levelKey) => setCurriculum({ id: "general", levelKey, year: "" });
  const typeClass = (v) => { setClassName(v); setBand(guessBand(v)); };
  const onFile = async (file) => {
    if (!file) return;
    setBusy(true); setNote("");
    try {
      const { text } = await readSchemeFile(file);
      const cs = condenseSchemeText(text, MAX_SYLLABUS_CHARS);
      setPastedSyllabus(cs.text);
      setNote(cs.truncated ? "Long file: only part of it fits. Check the text below." : "File read. Check the text below.");
    } catch (e) {
      setNote(e instanceof SchemeReadError ? e.message : "Couldn't read that file. Try another one, or paste the text.");
    } finally { setBusy(false); }
  };
  const gap = { marginTop: 16 };

  return (
    <div style={S.card}>
      <CardTitle F={F} mb={20} desc="Type your class and subject, then add your own scheme of learning or syllabus.">Class and subject</CardTitle>
      <label htmlFor={`${uid}-class`} style={S.lbl}>Class *</label>
      <input id={`${uid}-class`} value={className} maxLength={40} onChange={e => typeClass(e.target.value)} placeholder="e.g. Year 7" style={S.sel} />
      {className.trim() && (
        <div style={gap}>
          <label htmlFor={`${uid}-age`} style={S.lbl}>Learners’ age *</label>
          <select id={`${uid}-age`} value={curriculum.levelKey} onChange={e => setBand(e.target.value)} style={S.sel}>
            <option value="">- Select age -</option>
            {AGES.map(([k, l]) => <option key={k} value={k}>{l} years</option>)}
          </select>
        </div>
      )}
      <div style={gap}>
        <label htmlFor={`${uid}-subject`} style={S.lbl}>Subject *</label>
        <input id={`${uid}-subject`} list={`${uid}-list`} value={subject} maxLength={60} onChange={e => setSubject(e.target.value)} placeholder="e.g. Biology" style={S.sel} />
        <datalist id={`${uid}-list`}>{SUBJECTS.map(s => <option key={s} value={s} />)}</datalist>
      </div>
      <div style={gap}>
        <label htmlFor={`${uid}-file`} style={S.lbl}>Upload your scheme of learning or syllabus</label>
        <input id={`${uid}-file`} type="file" accept={SCHEME_ACCEPT} disabled={busy} onChange={e => { onFile(e.target.files?.[0]); e.target.value = ""; }} style={{ fontFamily: F, fontSize: 13 }} />
        <p role="status" style={{ margin: "8px 0 0", fontSize: 13, fontFamily: F }}>{busy ? "Reading your file…" : note}</p>
        <label htmlFor={`${uid}-text`} style={S.lbl}>Or paste or type your topics *</label>
        <textarea id={`${uid}-text`} rows={6} value={pastedSyllabus} maxLength={MAX_SYLLABUS_CHARS} onChange={e => setPastedSyllabus(e.target.value)} style={{ ...S.sel, height: "auto", padding: 12 }} />
      </div>
    </div>
  );
}
