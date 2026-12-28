"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useFitViewport } from "./useFitViewport";

/**
 * A multi-value filter (value = comma-separated keys).
 * Default: a filter pill that opens a checkbox list (search box for long lists); when active the pill is filled
 * green with a × that clears it. `inline`: the checkbox list itself, for the filters drawer.
 */
export default function MultiSelect({ label, value, options, onChange, searchable, inline, className = "" }: {
  label: string; value: string | undefined; options: [string, string][]; onChange(v: string | undefined): void; searchable?: boolean;
  inline?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const chosen = useMemo(() => new Set((value ?? "").split(",").filter(Boolean)), [value]);
  useFitViewport(pop, open);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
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
  const find = (searchable || options.length > 12) && (
    <input autoFocus={!inline} type="search" placeholder={`Find ${label.toLowerCase()}…`} aria-label={`Find ${label.toLowerCase()}`} value={q}
      onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 6, minHeight: 34 }} />);
  const list = (
    <div className="ms-list" style={{ maxHeight: inline ? 200 : 280 }}>
      {shown.length === 0 && <div className="small muted" style={{ padding: 8 }}>No matches</div>}
      {shown.map(([k, l]) => (
        <label key={k} className="row small" style={{ gap: 8, padding: "5px 6px", cursor: "pointer", fontWeight: chosen.has(k) ? 700 : 400 }}>
          <input type="checkbox" checked={chosen.has(k)} onChange={() => toggle(k)} style={{ width: "auto", minHeight: 0 }} /> {l}
        </label>))}
    </div>);

  if (inline) {
    return (
      <fieldset className="ms-inline">
        <legend className="spread">
          <span>{label}{chosen.size > 0 && <span className="muted" style={{ fontWeight: 400 }}> · {chosen.size} chosen</span>}</span>
          {chosen.size > 0 && <button type="button" className="linkbtn" onClick={() => onChange(undefined)}>Clear</button>}
        </legend>
        {find}
        {list}
      </fieldset>);
  }
  const on = chosen.size > 0;
  return (
    <div ref={box} className={`chip-x ${on ? "on" : "idle"} ${className}`}>
      <button ref={btn} type="button" className={`pill ${on ? "on" : ""}`} aria-expanded={open} aria-haspopup="listbox"
        onClick={() => setOpen(!open)} style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "inline-block", lineHeight: "38px" }}>
        {label}: {summary}
      </button>
      {on && <button type="button" className="pill-x" aria-label={`Clear the ${label.toLowerCase()} filter`} title={`Clear ${label.toLowerCase()}`}
        onClick={() => { onChange(undefined); setOpen(false); }}>×</button>}
      {open && (
        <div ref={pop} className="card popover" role="listbox" aria-multiselectable="true" aria-label={label} style={{ left: 0, top: 46, width: 260, padding: 8 }}>
          {find}
          {list}
          {on && <button type="button" className="btn ghost sm" onClick={() => onChange(undefined)}>Clear {label.toLowerCase()}</button>}
        </div>)}
    </div>
  );
}
