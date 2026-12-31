/**
 * CurriculumFlag - the flag (or neutral emblem) that goes with a curriculum, drawn as inline vectors.
 *
 * The Timetable app shows the same flags as images from a third-party website. This app is used on phones with weak or no
 * data, so the flags are drawn here instead: they appear instantly, work offline, stay sharp at any size and never contact
 * another site. The country code comes from the Timetable data ("gb", "us", or null for a curriculum that belongs to no single
 * country, such as the IB or Montessori, which get the globe emblem, exactly as in the Timetable app).
 */
import { useId } from "react";

const BOX = { display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0, borderRadius: 4, overflow: "hidden", boxShadow: "0 0 0 1px rgba(15,23,42,.18)", background: "#fff" };

function Ghana() {
  return (
    <svg viewBox="0 0 48 32" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <rect width="48" height="10.67" y="0" fill="#CE1126" />
      <rect width="48" height="10.66" y="10.67" fill="#FCD116" />
      <rect width="48" height="10.67" y="21.33" fill="#006B3F" />
      <polygon points="24,10.2 25.76,14.6 30.5,14.9 26.85,17.9 28.05,22.5 24,19.9 19.95,22.5 21.15,17.9 17.5,14.9 22.24,14.6" fill="#111" />
    </svg>
  );
}

function UnitedKingdom() {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 60 30" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <clipPath id={`${id}-c`}><path d="M30,15 h30 v15 z v15 h-30 z h-30 v-15 z v-15 h30 z" /></clipPath>
      <rect width="60" height="30" fill="#012169" />
      <path d="M0,0 L60,30 M60,0 L0,30" stroke="#fff" strokeWidth="6" />
      <path d="M0,0 L60,30 M60,0 L0,30" clipPath={`url(#${id}-c)`} stroke="#C8102E" strokeWidth="4" />
      <path d="M30,0 v30 M0,15 h60" stroke="#fff" strokeWidth="10" />
      <path d="M30,0 v30 M0,15 h60" stroke="#C8102E" strokeWidth="6" />
    </svg>
  );
}

// 13 stripes; the canton holds 50 stars in 9 rows (6 and 5 alternating), shown as dots at this size
const STARS = Array.from({ length: 9 }, (_, j) => Array.from({ length: j % 2 === 0 ? 6 : 5 }, (_, i) => [j % 2 === 0 ? 6.3 + i * 12.66 : 12.63 + i * 12.66, 5.4 + j * 10.8]));
function UnitedStates() {
  return (
    <svg viewBox="0 0 190 100" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <rect width="190" height="100" fill="#fff" />
      {Array.from({ length: 7 }, (_, i) => <rect key={i} y={(i * 2 * 100) / 13} width="190" height={100 / 13} fill="#B22234" />)}
      <rect width="76" height={(7 * 100) / 13} fill="#3C3B6E" />
      {STARS.flat().map(([x, y], k) => <circle key={k} cx={x} cy={y} r="2.3" fill="#fff" />)}
    </svg>
  );
}

function Globe({ size }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ color: "var(--accent, #0d9488)" }}>
      <circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  );
}

const FLAGS = { gh: Ghana, gb: UnitedKingdom, us: UnitedStates };

/** @param {{ code?: string|null, width?: number }} props  code: "gh" | "gb" | "us" | null (null or unknown = globe emblem) */
export default function CurriculumFlag({ code, width = 36 }) {
  const Flag = FLAGS[code];
  const height = Math.round((width * 2) / 3);
  if (!Flag) return <span style={{ ...BOX, width, height, boxShadow: "none", background: "transparent" }} data-flag="globe"><Globe size={Math.round(height * 1.05)} /></span>;
  return <span style={{ ...BOX, width, height }} data-flag={code}><Flag /></span>;
}
