"use client";
import { useDeferredValue, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ACTIVITY_TYPES, AREAS, LEAD_SOURCES, SITE_STATUSES, SOURCE_LABEL, STATUS_LABEL, type Profile, type Territory } from "@/lib/types";
import { activeFilterCount, parseAge, splitMulti, type MapFilters } from "@/lib/points";
import { T2_LABEL, T2_REASONS } from "@/lib/tier2";
import { ageText } from "@/lib/campaign";
import MultiSelect from "@/components/list/MultiSelect";
import { TIER_COLOUR } from "./colours";
import { OUTCOME_SHORT } from "@/lib/knock";

interface Props {
  f: MapFilters; set(f: MapFilters): void; suburbs: string[]; territories: Territory[]; closers: Profile[]; tags: string[];
  /** live site counts per tier for the other filters */
  counts: { t1: number; t2: number } | null;
  /** sites a draft filter would show (the drawer's Apply button) */
  countFor?(f: MapFilters): number | null;
}
type Opts = [string, string][];

/** A filter chip that is a native select; when active it is filled green with a × that clears it. */
function ChipSelect({ label, value, options, anyLabel, onChange }: { label: string; value?: string; options: Opts; anyLabel: string; onChange(v?: string): void }) {
  const on = Boolean(value);
  return (
    <span className={`chip-x ${on ? "on" : "idle"}`}>
      <select className={`pill ${on ? "on" : ""}`} aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">{anyLabel}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {on && <button type="button" className="pill-x" aria-label={`Clear the ${label.toLowerCase()} filter`} title={`Clear ${label.toLowerCase()}`} onClick={() => onChange(undefined)}>×</button>}
    </span>
  );
}
/** An active filter with no control of its own in the bar (street from search, older "has lead" links): label + ×. */
function ChipTag({ label, onClear }: { label: string; onClear(): void }) {
  return (
    <span className="chip-x on">
      <span className="pill on">{label}</span>
      <button type="button" className="pill-x" aria-label={`Clear ${label}`} title="Remove this filter" onClick={onClear}>×</button>
    </span>
  );
}

const AREA_OPTS: Opts = AREAS.map((a) => [a, a]);
const YES_NO = (yes: string, no: string): Opts => [["yes", yes], ["no", no]];
const STATUS_OPTS: Opts = SITE_STATUSES.map((s) => [s, STATUS_LABEL[s]]);
const SOURCE_OPTS: Opts = LEAD_SOURCES.map((s) => [s, SOURCE_LABEL[s]]);
const T2_OPTS: Opts = [...T2_REASONS.map((r) => [r, T2_LABEL[r]] as [string, string]), ["unknown", "Not worked out yet"]];
const OUTCOME_OPTS: Opts = [["none", "Not visited"], ...ACTIVITY_TYPES.filter((t) => t !== "admin_note").map((t) => [t, OUTCOME_SHORT[t]] as [string, string])];
const KNOCK_OPTS: Opts = [["ok", "OK ✓"], ["amber", "Amber ⚠"], ["red", "Red ✕"], ["no_gps", "No GPS"]];
const KNOCK_SHORT = (f: MapFilters) => `Knock check: ${splitMulti(f.knock).map((k) => KNOCK_OPTS.find(([v]) => v === k)?.[1].replace(/ [✓⚠✕]$/, "") ?? k).join(", ")}`;
const T2_SHORT = (f: MapFilters) => {
  const rs = splitMulti(f.t2);
  const what = rs.length === 1 ? (T2_OPTS.find(([v]) => v === rs[0])?.[1] ?? rs[0]) : rs.length ? `${rs.length} reasons` : "";
  return `Why Tier 2: ${[what, f.t2_max ? `fails ≤ ${f.t2_max}` : ""].filter(Boolean).join(", ")}`;
};
const DOOR_SHORT = (f: MapFilters) => f.door_over
  ? `Last knocked over ${ageText(f.door_over)} ago${f.door_never === "1" ? " or never" : ""}`
  : "Never knocked (door)";

/** Filter chips across the top of the map/list (Tier, Area, Suburb, Fits 3-bed, Crane, Status) + the "More filters" drawer. */
export default function Filters({ f, set, suburbs, territories, closers, tags, counts, countFor }: Props) {
  const [more, setMore] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const put = (k: keyof MapFilters, v: string | undefined) => set({ ...f, [k]: v || undefined });
  const tierChip = (t: 1 | 2) => {
    const on = f.tier === String(t);
    const n = counts ? (t === 1 ? counts.t1 : counts.t2) : null;
    return (
      <button type="button" className={`pill ${on ? "on" : "idle"}`} aria-pressed={on} onClick={() => put("tier", on ? undefined : String(t))}
        title={on ? `Clear the Tier ${t} filter` : undefined}>
        {!on && <span className="dot" style={{ background: TIER_COLOUR[t] }} />}
        Tier {t}{n != null && ` · ${n.toLocaleString()}`}
        {on && <span aria-hidden style={{ fontSize: 17, lineHeight: 1, marginLeft: 2 }}>×</span>}
      </button>
    );
  };
  const total = activeFilterCount(f);
  const inChips = (["tier", "area", "suburb", "fits3", "crane", "status", "street"] as const).filter((k) => f[k]).length
    + (f.t2 || f.t2_max ? 1 : 0) + (f.door_over || f.door_never ? 1 : 0) + (f.knock ? 1 : 0);
  const extra = total - inChips;
  const close = () => { setMore(false); moreBtn.current?.focus(); };
  return (
    <>
      {tierChip(1)}
      {tierChip(2)}
      <ChipSelect label="Area" value={f.area} anyLabel="Area: All" options={AREA_OPTS.map(([v, l]) => [v, `Area: ${l}`])} onChange={(v) => put("area", v)} />
      <MultiSelect label="Suburb" value={f.suburb} options={suburbs.map((s) => [s, s])} onChange={(v) => put("suburb", v)} searchable />
      <ChipSelect label="Fits 3-bed" value={f.fits3} anyLabel="Fits 3-bed: any" options={YES_NO("Fits 3-bed", "Doesn't fit 3-bed")} onChange={(v) => put("fits3", v)} />
      <ChipSelect label="Crane" value={f.crane} anyLabel="Crane: any" options={YES_NO("Crane: needed", "Crane: none")} onChange={(v) => put("crane", v)} />
      <MultiSelect label="Status" value={f.status} options={STATUS_OPTS} onChange={(v) => put("status", v)} />
      {f.street && <ChipTag label={`Street: ${f.street}`} onClear={() => put("street", undefined)} />}
      {f.lead && <ChipTag label={`Has lead: ${f.lead}`} onClear={() => put("lead", undefined)} />}
      {(f.door_over || f.door_never) && <ChipTag label={DOOR_SHORT(f)} onClear={() => set({ ...f, door_over: undefined, door_never: undefined })} />}
      {(f.t2 || f.t2_max) && <ChipTag label={T2_SHORT(f)} onClear={() => set({ ...f, t2: undefined, t2_max: undefined })} />}
      {f.knock && <ChipTag label={KNOCK_SHORT(f)} onClear={() => put("knock", undefined)} />}
      <button ref={moreBtn} type="button" className={`pill ${extra > 0 ? "on" : ""}`} onClick={() => setMore(true)} aria-expanded={more} aria-haspopup="dialog">
        <span className="wide-only">More filters{extra > 0 ? ` · ${extra}` : ""}</span>
        <span className="narrow-only">Filters{total > 0 ? ` · ${total}` : ""}</span>
      </button>
      {total > 0 && (
        <button type="button" className="btn ghost sm" onClick={() => set({})} title="Remove every filter">
          Clear all ({total})
        </button>)}
      {more && <FilterDrawer initial={f} onApply={(d) => { set(d); close(); }} onClose={close} countFor={countFor}
        suburbs={suburbs} territories={territories} closers={closers} tags={tags} />}
    </>
  );
}

/** min – max number inputs for the drawer (writes to the draft as you type; Apply puts it in the URL). */
function Range({ label, lo, hi, onChange, step = 1, prefix = "" }: {
  label: string; lo?: string; hi?: string; onChange(lo?: string, hi?: string): void; step?: number; prefix?: string;
}) {
  return (
    <div role="group" aria-label={label} className="field" style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700, color: "var(--ink-2)" }}>
      {label}
      <div className="range">
        <input type="number" step={step} inputMode="numeric" placeholder={`${prefix}min`} aria-label={`${label} minimum`} value={lo ?? ""}
          onChange={(e) => onChange(e.target.value.trim() || undefined, hi)} />
        <span className="muted">–</span>
        <input type="number" step={step} inputMode="numeric" placeholder={`${prefix}max`} aria-label={`${label} maximum`} value={hi ?? ""}
          onChange={(e) => onChange(lo, e.target.value.trim() || undefined)} />
      </div>
    </div>
  );
}

/**
 * "Last knocked more than [6] [months] ago" (+ "or never knocked"): the last door outcome a closer recorded, not
 * counting flyer drops or admin notes. Writes door_over = "6m" / "90d" and door_never = "1".
 */
function DoorAge({ value, never, onChange }: { value?: string; never: boolean; onChange(over: string | undefined, never: boolean): void }) {
  const a = parseAge(value);
  const [n, setN] = useState(a ? String(a.n) : "");
  const [unit, setUnit] = useState<"m" | "d">(a?.unit ?? "m");
  // "Clear all" empties the draft: empty the box too
  useEffect(() => { if (!value && /^\d+$/.test(n)) setN(""); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const emit = (nn: string, u: "m" | "d", nv: boolean) => onChange(/^\d+$/.test(nn) ? `${Number(nn)}${u}` : undefined, nv);
  return (
    <div role="group" aria-label="Last knocked" className="field" style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700, color: "var(--ink-2)" }}>
      Last knocked more than
      <div className="range" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.4fr)" }}>
        <input type="number" min={0} step={1} inputMode="numeric" placeholder="e.g. 6" aria-label="Last knocked more than (number)" value={n}
          onChange={(e) => { setN(e.target.value); emit(e.target.value, unit, never); }} />
        <select aria-label="Unit" value={unit} onChange={(e) => { const u = e.target.value as "m" | "d"; setUnit(u); emit(n, u, never); }}>
          <option value="m">months ago</option><option value="d">days ago</option>
        </select>
      </div>
      <label className="row small" style={{ gap: 6, fontWeight: 600 }}>
        <input type="checkbox" checked={never} onChange={(e) => emit(n, unit, e.target.checked)} /> {n ? "or never knocked" : "Never knocked (no door outcome yet)"}
      </label>
      <span className="small muted" style={{ fontWeight: 400 }}>Door outcomes only: flyer drops and admin notes don&apos;t count.</span>
    </div>
  );
}

/**
 * Every filter, grouped (Location, Site, Money, Activity), in a right-side drawer. Changes are a draft until Apply;
 * Clear all empties the draft. Escape or the scrim closes without applying. Rendered into <body> so no parent
 * stacking context or overflow can clip it.
 */
function FilterDrawer({ initial, onApply, onClose, countFor, suburbs, territories, closers, tags }: {
  initial: MapFilters; onApply(f: MapFilters): void; onClose(): void; countFor?(f: MapFilters): number | null;
  suburbs: string[]; territories: Territory[]; closers: Profile[]; tags: string[];
}) {
  const [d, setD] = useState<MapFilters>(initial);
  const panel = useRef<HTMLElement>(null);
  const titleId = useId();
  const put = (k: keyof MapFilters, v: string | undefined) => setD((x) => ({ ...x, [k]: v || undefined }));
  const upd = (k: keyof MapFilters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => put(k, e.target.value);
  const range = (k: "net" | "m2" | "rent" | "cost" | "dist") => (lo?: string, hi?: string) => setD((x) => ({ ...x, [`${k}_min`]: lo, [`${k}_max`]: hi }));
  const deferred = useDeferredValue(d);
  const n = countFor ? countFor(deferred) : null;

  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const el = panel.current;
    el?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeRef.current(); return; }
      if (e.key !== "Tab" || !el) return;
      const items = [...el.querySelectorAll<HTMLElement>("button, input, select, textarea, [tabindex]:not([tabindex='-1'])")].filter((x) => !x.hasAttribute("disabled") && x.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  const sel = (k: keyof MapFilters, label: string, opts: Opts, any = "Any") => (
    <label className="field">{label}
      <select value={d[k] ?? ""} onChange={upd(k)}><option value="">{any}</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  );
  const closerOpts: Opts = [["none", "— None —"], ...closers.map((c) => [c.id, c.name || c.email || c.id] as [string, string])];
  const terrOpts: Opts = [["none", "— None —"], ...territories.map((t) => [t.id, t.name] as [string, string])];
  const count = activeFilterCount(d);

  return createPortal(
    <>
      <div className="drawer-scrim" onClick={onClose} aria-hidden />
      <aside ref={panel} className="drawer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="drawer-head">
          <div>
            <h2 id={titleId}>Filters</h2>
            <div className="small muted">{count ? `${count} active` : "No filters"}{n != null && ` · ${n.toLocaleString()} sites`}</div>
          </div>
          <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close filters" data-autofocus>✕</button>
        </div>
        <div className="drawer-body">
          <section className="fgroup" aria-label="Location">
            <h3>Location</h3>
            {sel("area", "Area", AREA_OPTS, "All areas")}
            <MultiSelect inline label="Suburb" value={d.suburb} options={suburbs.map((s) => [s, s])} onChange={(v) => put("suburb", v)} searchable />
            <MultiSelect inline label="Territory" value={d.territory} options={terrOpts} onChange={(v) => put("territory", v)} />
            {sel("ipa", "Priority area (IPA)", YES_NO("In a priority area", "Not in a priority area"))}
            {d.street && (
              <div className="field">Street
                <div className="row" style={{ gap: 8 }}><span className="pill on" style={{ height: 32 }}>{d.street}</span><button type="button" className="linkbtn" onClick={() => put("street", undefined)}>Remove</button></div>
              </div>)}
          </section>
          <section className="fgroup" aria-label="Site">
            <h3>Site</h3>
            <div className="pair">
              {sel("tier", "Tier", [["1", "Tier 1"], ["2", "Tier 2"]], "Both tiers")}
              {sel("best", "Best option", [["3bed", "3-bed"], ["2bed", "2-bed"]])}
              {sel("fits3", "Fits 3-bed", YES_NO("Fits 3-bed", "Doesn't fit 3-bed"))}
              {sel("fits2", "Fits 2-bed", YES_NO("Fits 2-bed", "Doesn't fit 2-bed"))}
              {sel("crane", "Crane", YES_NO("Needed", "None"))}
              {sel("dnk", "Do not knock", YES_NO("Do not knock", "OK to knock"))}
            </div>
            <Range label="Site m²" lo={d.m2_min} hi={d.m2_max} onChange={range("m2")} />
            <MultiSelect inline label="Why Tier 2" value={d.t2} options={T2_OPTS} onChange={(v) => put("t2", v)} />
            <label className="field">Fails at most (Tier 1 rules)
              <input type="number" min={1} step={1} inputMode="numeric" placeholder="Any number" value={d.t2_max ?? ""} onChange={upd("t2_max")} />
            </label>
            <div className="small muted" style={{ marginTop: -4 }}>Why Tier 2 is the first Tier 1 rule the site fails; Tier 1 sites have none.</div>
          </section>
          <section className="fgroup" aria-label="Money">
            <h3>Money</h3>
            <Range label="Net $/wk (after running costs)" lo={d.net_min} hi={d.net_max} onChange={range("net")} prefix="$" />
            <Range label="Rent $/wk" lo={d.rent_min} hi={d.rent_max} onChange={range("rent")} prefix="$" />
            <Range label="All-in cost" lo={d.cost_min} hi={d.cost_max} onChange={range("cost")} step={1000} prefix="$" />
          </section>
          <section className="fgroup" aria-label="Activity">
            <h3>Activity</h3>
            <MultiSelect inline label="Status" value={d.status} options={STATUS_OPTS} onChange={(v) => put("status", v)} />
            <MultiSelect inline label="Closer" value={d.closer} options={closerOpts} onChange={(v) => put("closer", v)} />
            <MultiSelect inline label="Lead source" value={d.source} options={SOURCE_OPTS} onChange={(v) => put("source", v)} />
            {sel("lead", "Has a lead", YES_NO("Has a lead", "No lead"))}
            <MultiSelect inline label="Tags" value={d.tags} options={tags.map((t) => [t, t])} onChange={(v) => put("tags", v)} searchable />
            <div className="pair">
              <label className="field">Last activity from<input type="date" value={d.from ?? ""} onChange={upd("from")} /></label>
              <label className="field">to<input type="date" value={d.to ?? ""} onChange={upd("to")} /></label>
            </div>
            <label className="row small" style={{ gap: 6, fontWeight: 700 }}>
              <input type="checkbox" checked={d.never === "1"} onChange={(e) => put("never", e.target.checked ? "1" : undefined)} /> Never knocked
            </label>
            <h3 style={{ marginTop: 6 }}>Last visit</h3>
            <MultiSelect inline label="Visited by" value={d.visitor} options={[["none", "— Never visited —"], ...closerOpts.slice(1)]} onChange={(v) => put("visitor", v)} />
            <MultiSelect inline label="Last outcome" value={d.outcome} options={OUTCOME_OPTS} onChange={(v) => put("outcome", v)} />
            <MultiSelect inline label="Knock check" value={d.knock} options={KNOCK_OPTS} onChange={(v) => put("knock", v)} />
            <Range label="Distance from house (m)" lo={d.dist_min} hi={d.dist_max} onChange={range("dist")} />
            <div className="pair">
              <label className="field">Last visited from<input type="date" value={d.visit_from ?? ""} onChange={upd("visit_from")} /></label>
              <label className="field">to<input type="date" value={d.visit_to ?? ""} onChange={upd("visit_to")} /></label>
            </div>
            <div className="small muted" style={{ marginTop: -4 }}>The latest visit by a closer (a flyer drop never replaces a door outcome). Knock check flags use the distances in Settings → Knock checks.</div>
            <DoorAge value={d.door_over} never={d.door_never === "1"} onChange={(over, never) => setD((x) => ({ ...x, door_over: over, door_never: never ? "1" : undefined }))} />
          </section>
          <p className="small muted" style={{ margin: "4px 0 0" }}>Filters are in the address bar: copy it, or save the view, to share it.</p>
        </div>
        <div className="drawer-foot">
          <button type="button" className="btn" onClick={() => setD({})} disabled={count === 0}>Clear all</button>
          <button type="button" className="btn primary" onClick={() => onApply(d)}>Apply{n != null && ` · ${n.toLocaleString()} sites`}</button>
        </div>
      </aside>
    </>,
    document.body,
  );
}
