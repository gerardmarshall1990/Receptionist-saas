"use client";
import { AREAS, SITE_STATUSES, STATUS_LABEL, type Profile, type Territory } from "@/lib/types";
import type { MapFilters } from "@/lib/points";

interface Props {
  f: MapFilters; set(f: MapFilters): void; suburbs: string[]; territories: Territory[]; closers: Profile[];
}
export default function Filters({ f, set, suburbs, territories, closers }: Props) {
  const upd = (k: keyof MapFilters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set({ ...f, [k]: e.target.value || undefined });
  const sel = (k: keyof MapFilters, label: string, opts: [string, string][]) => (
    <label className="field">{label}
      <select value={f[k] ?? ""} onChange={upd(k)}><option value="">Any</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  );
  return (
    <div className="grid" style={{ gap: 10 }}>
      {sel("tier", "Tier", [["tier1", "Tier 1"], ["tier2", "Tier 2"]])}
      {sel("area", "Area", AREAS.map((a) => [a, a]))}
      <label className="field">Suburb
        <input list="suburbs" value={f.suburb ?? ""} onChange={upd("suburb")} placeholder="Any" />
        <datalist id="suburbs">{suburbs.map((s) => <option key={s} value={s} />)}</datalist>
      </label>
      {sel("territory", "Territory", [["none", "— None —"], ...territories.map((t) => [t.id, t.name] as [string, string])])}
      {sel("closer", "Assigned closer", [["none", "— None —"], ...closers.map((c) => [c.id, c.name || c.email || c.id] as [string, string])])}
      {sel("status", "Status", SITE_STATUSES.map((s) => [s, STATUS_LABEL[s]]))}
      {sel("fits3", "Fits 3-bed", [["yes", "Yes"], ["no", "No (2-bed only)"]])}
      {sel("crane", "Crane", [["yes", "Needs crane"], ["no", "No crane"]])}
      {sel("lead", "Has lead", [["yes", "Yes"], ["no", "No"]])}
      <div className="row" style={{ gap: 6 }}>
        <label className="field" style={{ flex: 1 }}>Activity from<input type="date" value={f.from ?? ""} onChange={upd("from")} /></label>
        <label className="field" style={{ flex: 1 }}>to<input type="date" value={f.to ?? ""} onChange={upd("to")} /></label>
      </div>
      <button className="btn sm" onClick={() => set({})}>Clear filters</button>
    </div>
  );
}
