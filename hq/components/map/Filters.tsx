"use client";
import { useEffect, useRef, useState } from "react";
import { AREAS, LEAD_SOURCES, SITE_STATUSES, SOURCE_LABEL, STATUS_LABEL, type Profile, type Territory } from "@/lib/types";
import { activeFilterCount, type MapFilters } from "@/lib/points";
import MultiSelect from "@/components/list/MultiSelect";
import { TIER_COLOUR } from "./colours";

interface Props {
  f: MapFilters; set(f: MapFilters): void; suburbs: string[]; territories: Territory[]; closers: Profile[]; tags: string[];
  /** live site counts per tier for the other filters */
  counts: { t1: number; t2: number } | null;
}

/** A min/max pair of number inputs that only writes to the URL once typing pauses. */
function Range({ label, lo, hi, onChange, step = 1, prefix = "" }: {
  label: string; lo?: string; hi?: string; onChange(lo?: string, hi?: string): void; step?: number; prefix?: string;
}) {
  const [a, setA] = useState(lo ?? "");
  const [b, setB] = useState(hi ?? "");
  useEffect(() => { setA(lo ?? ""); setB(hi ?? ""); }, [lo, hi]);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const push = (x: string, y: string) => {
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => onChange(x.trim() || undefined, y.trim() || undefined), 450);
  };
  return (
    <div className="field" role="group" aria-label={label} style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700, color: "var(--ink-2)" }}>
      {label}
      <div className="row" style={{ gap: 6 }}>
        <input type="number" step={step} inputMode="numeric" placeholder={`${prefix}min`} aria-label={`${label} minimum`} value={a}
          onChange={(e) => { setA(e.target.value); push(e.target.value, b); }} />
        <span className="muted">–</span>
        <input type="number" step={step} inputMode="numeric" placeholder={`${prefix}max`} aria-label={`${label} maximum`} value={b}
          onChange={(e) => { setB(e.target.value); push(a, e.target.value); }} />
      </div>
    </div>
  );
}

/** Filter chips across the top of the map/list (Tier, Area, Suburb, Fits 3-bed, Crane, Status) + a "More filters" popover. */
export default function Filters({ f, set, suburbs, territories, closers, tags, counts }: Props) {
  const [more, setMore] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more) return;
    const close = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (pop.current && !pop.current.contains(el)) setMore(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [more]);
  const put = (k: keyof MapFilters, v: string | undefined) => set({ ...f, [k]: v || undefined });
  const upd = (k: keyof MapFilters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => put(k, e.target.value);
  const range = (k: "net" | "m2" | "rent" | "cost") => (lo?: string, hi?: string) => set({ ...f, [`${k}_min`]: lo, [`${k}_max`]: hi });
  const yesNo = (k: keyof MapFilters, label: string, yesL: string, noL: string) => (
    <label className="field">{label}
      <select value={f[k] ?? ""} onChange={upd(k)}><option value="">Any</option><option value="yes">{yesL}</option><option value="no">{noL}</option></select>
    </label>
  );
  const tierChip = (t: 1 | 2) => {
    const on = f.tier === String(t);
    const n = counts ? (t === 1 ? counts.t1 : counts.t2) : null;
    return (
      <button type="button" className={`pill ${on ? "on" : ""}`} aria-pressed={on} onClick={() => put("tier", on ? undefined : String(t))}>
        {!on && <span className="dot" style={{ background: TIER_COLOUR[t] }} />}
        Tier {t}{n != null && ` · ${n.toLocaleString()}`}
      </button>
    );
  };
  const total = activeFilterCount(f);
  const inChips = (["tier", "area", "suburb", "fits3", "crane", "status"] as const).filter((k) => f[k]).length;
  const extra = total - inChips;
  const closerOpts: [string, string][] = [["none", "— None —"], ...closers.map((c) => [c.id, c.name || c.email || c.id] as [string, string])];
  const terrOpts: [string, string][] = [["none", "— None —"], ...territories.map((t) => [t.id, t.name] as [string, string])];
  return (
    <>
      {tierChip(1)}
      {tierChip(2)}
      <select className={`pill ${f.area ? "on" : ""}`} aria-label="Area" value={f.area ?? ""} onChange={upd("area")}>
        <option value="">Area: All</option>{AREAS.map((a) => <option key={a} value={a}>Area: {a}</option>)}
      </select>
      <MultiSelect label="Suburb" value={f.suburb} options={suburbs.map((s) => [s, s])} onChange={(v) => put("suburb", v)} searchable />
      <select className={`pill ${f.fits3 ? "on" : ""}`} aria-label="Fits 3-bed" value={f.fits3 ?? ""} onChange={upd("fits3")}>
        <option value="">Fits 3-bed: any</option><option value="yes">Fits 3-bed</option><option value="no">Doesn&apos;t fit 3-bed</option>
      </select>
      <select className={`pill ${f.crane ? "on" : ""}`} aria-label="Crane" value={f.crane ?? ""} onChange={upd("crane")}>
        <option value="">Crane: any</option><option value="yes">Crane: needed</option><option value="no">Crane: none</option>
      </select>
      <MultiSelect label="Status" value={f.status} options={SITE_STATUSES.map((s) => [s, STATUS_LABEL[s]])} onChange={(v) => put("status", v)} />
      {f.street && (
        <button type="button" className="pill on" onClick={() => put("street", undefined)} title="Remove the street filter">
          Street: {f.street} ✕
        </button>)}
      <div ref={pop} style={{ position: "relative" }}>
        <button type="button" className={`pill ${extra > 0 ? "on" : ""}`} onClick={() => setMore(!more)} aria-expanded={more}>More filters{extra > 0 ? ` · ${extra}` : ""}</button>
        {more && (
          <div className="card" style={{ position: "absolute", right: 0, top: 48, width: 560, maxWidth: "90vw", zIndex: 1200, padding: 16, boxShadow: "var(--shadow)" }}>
            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <label className="field">Best option
                <select value={f.best ?? ""} onChange={upd("best")}><option value="">Any</option><option value="3bed">3-bed</option><option value="2bed">2-bed</option></select>
              </label>
              {yesNo("fits2", "Fits 2-bed", "Fits 2-bed", "Doesn't fit 2-bed")}
              {yesNo("ipa", "Priority area (IPA)", "In a priority area", "Not in a priority area")}
              {yesNo("dnk", "Do not knock", "Do not knock", "OK to knock")}
              <Range label="Net $/wk (after running costs)" lo={f.net_min} hi={f.net_max} onChange={range("net")} prefix="$" />
              <Range label="Site m²" lo={f.m2_min} hi={f.m2_max} onChange={range("m2")} />
              <Range label="Rent $/wk" lo={f.rent_min} hi={f.rent_max} onChange={range("rent")} prefix="$" />
              <Range label="All-in cost" lo={f.cost_min} hi={f.cost_max} onChange={range("cost")} step={1000} prefix="$" />
              <div className="row" style={{ gap: 6, gridColumn: "1 / -1" }}>
                <label className="field" style={{ flex: 1 }}>Last activity from<input type="date" value={f.from ?? ""} onChange={upd("from")} /></label>
                <label className="field" style={{ flex: 1 }}>to<input type="date" value={f.to ?? ""} onChange={upd("to")} /></label>
                <label className="row small" style={{ gap: 6, fontWeight: 700, alignSelf: "flex-end", minHeight: 40 }}>
                  <input type="checkbox" checked={f.never === "1"} onChange={(e) => put("never", e.target.checked ? "1" : undefined)} /> Never knocked
                </label>
              </div>
            </div>
            <div className="row" style={{ flexWrap: "wrap", gap: 8, marginTop: 12 }}>
              <MultiSelect label="Closer" value={f.closer} options={closerOpts} onChange={(v) => put("closer", v)} />
              <MultiSelect label="Territory" value={f.territory} options={terrOpts} onChange={(v) => put("territory", v)} />
              <MultiSelect label="Lead source" value={f.source} options={LEAD_SOURCES.map((s) => [s, SOURCE_LABEL[s]])} onChange={(v) => put("source", v)} />
              <MultiSelect label="Tags" value={f.tags} options={tags.map((t) => [t, t])} onChange={(v) => put("tags", v)} searchable />
              {f.lead && <button type="button" className="pill on" onClick={() => put("lead", undefined)}>Has lead: {f.lead} ✕</button>}
            </div>
            <div className="small muted" style={{ marginTop: 10 }}>Filters are in the address bar: copy it, or save the view, to share it.</div>
          </div>)}
      </div>
      {total > 0 && (
        <button type="button" className="btn ghost sm" onClick={() => { set({}); setMore(false); }} title="Remove every filter">
          Clear all ({total})
        </button>)}
    </>
  );
}
