"use client";
import { useEffect, useRef, useState } from "react";
import { AREAS, SITE_STATUSES, STATUS_LABEL, type Profile, type Territory } from "@/lib/types";
import type { MapFilters } from "@/lib/points";
import { TIER_COLOUR } from "./colours";

interface Props {
  f: MapFilters; set(f: MapFilters): void; suburbs: string[]; territories: Territory[]; closers: Profile[];
  /** live site counts per tier for the other filters */
  counts: { t1: number; t2: number } | null;
}

/** Filter chips across the top of the map (design: "Tier 1 · 13,317", Area, Fits 3-bed, Crane, Status) + a "More" popover. */
export default function Filters({ f, set, suburbs, territories, closers, counts }: Props) {
  const [more, setMore] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more) return;
    const close = (e: MouseEvent) => { if (pop.current && !pop.current.contains(e.target as Node)) setMore(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [more]);
  const put = (k: keyof MapFilters, v: string | undefined) => set({ ...f, [k]: v || undefined });
  const upd = (k: keyof MapFilters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => put(k, e.target.value);
  const sel = (k: keyof MapFilters, label: string, opts: [string, string][]) => (
    <label className="field">{label}
      <select value={f[k] ?? ""} onChange={upd(k)}><option value="">Any</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  );
  const tierChip = (t: 1 | 2) => {
    const on = f.tier === `tier${t}`;
    const n = counts ? (t === 1 ? counts.t1 : counts.t2) : null;
    return (
      <button type="button" className={`pill ${on ? "on" : ""}`} aria-pressed={on} onClick={() => put("tier", on ? undefined : `tier${t}`)}>
        {!on && <span className="dot" style={{ background: TIER_COLOUR[t] }} />}
        Tier {t}{n != null && ` · ${n.toLocaleString()}`}
      </button>
    );
  };
  const extra = (["suburb", "territory", "closer", "lead", "from", "to"] as const).filter((k) => f[k]).length;
  return (
    <>
      {tierChip(1)}
      {tierChip(2)}
      <select className={`pill ${f.area ? "on" : ""}`} aria-label="Area" value={f.area ?? ""} onChange={upd("area")}>
        <option value="">Area: All</option>{AREAS.map((a) => <option key={a} value={a}>Area: {a}</option>)}
      </select>
      <select className={`pill ${f.fits3 ? "on" : ""}`} aria-label="Fits 3-bed" value={f.fits3 ?? ""} onChange={upd("fits3")}>
        <option value="">Fits 3-bed: any</option><option value="yes">Fits 3-bed</option><option value="no">2-bed only</option>
      </select>
      <select className={`pill ${f.crane ? "on" : ""}`} aria-label="Crane" value={f.crane ?? ""} onChange={upd("crane")}>
        <option value="">Crane: any</option><option value="yes">Crane: needed</option><option value="no">Crane: none</option>
      </select>
      <select className={`pill ${f.status ? "on" : ""}`} aria-label="Status" value={f.status ?? ""} onChange={upd("status")}>
        <option value="">Status: any</option>{SITE_STATUSES.map((s) => <option key={s} value={s}>Status: {STATUS_LABEL[s]}</option>)}
      </select>
      <div ref={pop} style={{ position: "relative" }}>
        <button type="button" className={`pill ${extra ? "on" : ""}`} onClick={() => setMore(!more)} aria-expanded={more}>More{extra ? ` · ${extra}` : ""}</button>
        {more && (
          <div className="card grid" style={{ position: "absolute", right: 0, top: 48, width: 300, zIndex: 1200, padding: 16, gap: 10, boxShadow: "var(--shadow)" }}>
            <label className="field">Suburb
              <input list="suburbs" value={f.suburb ?? ""} onChange={upd("suburb")} placeholder="Any" />
              <datalist id="suburbs">{suburbs.map((s) => <option key={s} value={s} />)}</datalist>
            </label>
            {sel("territory", "Territory", [["none", "— None —"], ...territories.map((t) => [t.id, t.name] as [string, string])])}
            {sel("closer", "Assigned closer", [["none", "— None —"], ...closers.map((c) => [c.id, c.name || c.email || c.id] as [string, string])])}
            {sel("lead", "Has lead", [["yes", "Yes"], ["no", "No"]])}
            <div className="row" style={{ gap: 6 }}>
              <label className="field" style={{ flex: 1 }}>Activity from<input type="date" value={f.from ?? ""} onChange={upd("from")} /></label>
              <label className="field" style={{ flex: 1 }}>to<input type="date" value={f.to ?? ""} onChange={upd("to")} /></label>
            </div>
            <button type="button" className="btn sm" onClick={() => { set({}); setMore(false); }}>Clear all filters</button>
            <div className="small muted">Filters are in the address bar: copy it to share this view.</div>
          </div>)}
      </div>
    </>
  );
}
