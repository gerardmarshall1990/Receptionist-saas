"use client";
import { useEffect, useMemo, useRef, useState } from "react";

/** A filter pill that opens a checkbox list (with a search box for long lists). Value = comma-separated keys. */
export default function MultiSelect({ label, value, options, onChange, searchable }: {
  label: string; value: string | undefined; options: [string, string][]; onChange(v: string | undefined): void; searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const chosen = useMemo(() => new Set((value ?? "").split(",").filter(Boolean)), [value]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const toggle = (k: string) => {
    const s = new Set(chosen);
    if (s.has(k)) s.delete(k); else s.add(k);
    onChange(s.size ? [...s].join(",") : undefined);
  };
  const shown = q ? options.filter(([, l]) => l.toLowerCase().includes(q.toLowerCase())) : options;
  const names = options.filter(([k]) => chosen.has(k)).map(([, l]) => l);
  const summary = chosen.size === 0 ? "any" : chosen.size === 1 ? names[0] ?? [...chosen][0] : `${chosen.size}`;
  return (
    <div ref={box} style={{ position: "relative" }}>
      <button type="button" className={`pill ${chosen.size ? "on" : ""}`} aria-expanded={open} aria-haspopup="listbox"
        onClick={() => setOpen(!open)} style={{ maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {label}: {summary}
      </button>
      {open && (
        <div className="card" role="listbox" aria-multiselectable="true" aria-label={label}
          style={{ position: "absolute", left: 0, top: 46, width: 260, zIndex: 1300, padding: 8, boxShadow: "var(--shadow)" }}>
          {(searchable || options.length > 12) && (
            <input autoFocus placeholder={`Find ${label.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 6, minHeight: 34 }} />)}
          <div style={{ maxHeight: 280, overflowY: "auto" }}>
            {shown.length === 0 && <div className="small muted" style={{ padding: 8 }}>No matches</div>}
            {shown.map(([k, l]) => (
              <label key={k} className="row small" style={{ gap: 8, padding: "5px 6px", cursor: "pointer", fontWeight: chosen.has(k) ? 700 : 400 }}>
                <input type="checkbox" checked={chosen.has(k)} onChange={() => toggle(k)} style={{ width: "auto", minHeight: 0 }} /> {l}
              </label>))}
          </div>
          {chosen.size > 0 && <button type="button" className="btn ghost sm" onClick={() => onChange(undefined)}>Clear {label.toLowerCase()}</button>}
        </div>)}
    </div>
  );
}
