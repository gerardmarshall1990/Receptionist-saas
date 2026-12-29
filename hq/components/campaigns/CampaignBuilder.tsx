"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { applyFilters, computeMetrics, parseAddresses, parseExtras, parseFilters, parsePoints, type MapFilters, type MapPoint, type SiteExtra } from "@/lib/points";
import { buildRows, COLUMNS, DEFAULT_SORT, parseSort, sortRows, sortToString, type ColKey, type SortKey } from "@/lib/listColumns";
import { campaignTier, describeFilters, describeSort, inActiveCampaign, nzToday, splitCampaign, type CampaignInput, type DraftTerritory } from "@/lib/campaign";
import { hullPolygon } from "@/lib/territory";
import { paramsFromState, type SavedView } from "@/lib/views";
import { shortAddress } from "@/lib/address";
import { STATUS_LABEL, type Campaign, type GeoJSONPolygon, type Profile, type Settings, type Territory } from "@/lib/types";
import { TIER_COLOUR } from "@/components/map/colours";

const TerritoryMap = dynamic(() => import("@/components/territories/TerritoryMap"), { ssr: false, loading: () => <div className="empty">Loading map…</div> });

const SORTABLE = COLUMNS.filter((c) => !["address", "closer", "territory"].includes(c.key));
const fmtDay = (s: number | null) => (s == null ? "Never" : new Date(s * 1000).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "2-digit" }));

/**
 * Campaign builder: 1. the sites (current filter or a saved view, minus do-not-knock and, if chosen, sites already in
 * another live campaign), in the sort closers' routes follow; 2. name and dates; 3. auto-split into territories with a
 * closer each; then one create_campaign() call saves it all.
 */
export default function CampaignBuilder({ settings, people, territories, campaigns, views, initial }: {
  settings: Settings; people: Profile[]; territories: Territory[]; campaigns: Campaign[]; views: SavedView[]; initial: Record<string, string>;
}) {
  const sb = supabaseBrowser();
  const router = useRouter();
  const today = nzToday();
  const closers = people.filter((p) => p.role === "closer");
  const admins = people.filter((p) => p.role === "admin");
  const nameOf = useMemo(() => new Map(people.map((p) => [p.id, p.name || p.email || "—"])), [people]);
  const terrName = useMemo(() => new Map(territories.map((t) => [t.id, t.name])), [territories]);

  // ---- 1. source -------------------------------------------------------------------------------------------
  const fromUrl = useMemo(() => {
    const p = new URLSearchParams(initial);
    return { filters: parseFilters(p), sort: initial.sort ?? "" };
  }, [initial]);
  const [source, setSource] = useState<string>(initial.saved && views.some((v) => v.id === initial.saved) ? initial.saved : "current");
  const view = views.find((v) => v.id === source) ?? null;
  const base = useMemo(() => (view ? { filters: parseFilters(paramsFromState(view.state)), sort: view.state.sort ?? "" } : fromUrl), [view, fromUrl]);
  const [sortStr, setSortStr] = useState(base.sort);
  useEffect(() => { setSortStr(base.sort); }, [base]);
  const sort: SortKey[] = useMemo(() => { const s = parseSort(sortStr); return s.length ? s : DEFAULT_SORT; }, [sortStr]);
  const [leaveOutDnk, setLeaveOutDnk] = useState(true);
  useEffect(() => { setLeaveOutDnk(base.filters.dnk !== "yes"); }, [base]);
  const filters: MapFilters = useMemo(() => (leaveOutDnk && !base.filters.dnk ? { ...base.filters, dnk: "no" } : base.filters), [base, leaveOutDnk]);

  // ---- data ------------------------------------------------------------------------------------------------
  const [points, setPoints] = useState<MapPoint[] | null>(null);
  const [extras, setExtras] = useState<Map<string, SiteExtra> | null>(null);
  const [addresses, setAddresses] = useState<Map<string, string> | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    sb.rpc("map_points").then(({ data, error }: { data: unknown; error: { message: string } | null }) => {
      if (error) setErr(error.message); else setPoints(parsePoints(data as unknown[][]));
    });
    sb.rpc("site_lead_stats").then(({ data }: { data: unknown }) => setExtras(parseExtras((data ?? []) as unknown[][])));
    sb.rpc("site_addresses").then(({ data }: { data: unknown }) => setAddresses(parseAddresses((data ?? []) as unknown[][])));
  }, [sb]);
  const metrics = useMemo(() => computeMetrics(points ?? [], settings), [points, settings]);
  const ctx = useMemo(() => ({
    metrics, extras: extras ?? undefined, addresses: addresses ?? undefined,
    territoryCloser: new Map(territories.map((t) => [t.id, t.closer_id])),
  }), [metrics, extras, addresses, territories]);
  const needsStats = Boolean(filters.source || filters.never);
  const ready = points != null && (!needsStats || extras != null) && (!filters.street || addresses != null);
  const matched = useMemo(() => (ready ? applyFilters(points!, filters, ctx) : []), [ready, points, filters, ctx]);
  const busy = useMemo(() => inActiveCampaign(matched, territories, campaigns, today), [matched, territories, campaigns, today]);
  const busyCampaigns = useMemo(() => {
    const byTerr = new Map(territories.map((t) => [t.id, t.campaign_id]));
    const n = new Map<string, number>();
    for (const p of matched) if (busy.has(p.id)) { const c = byTerr.get(p.territory!)!; n.set(c, (n.get(c) ?? 0) + 1); }
    return [...n].map(([id, k]) => `${campaigns.find((c) => c.id === id)?.name ?? "?"} (${k.toLocaleString()})`);
  }, [matched, busy, territories, campaigns]);
  const [overlap, setOverlap] = useState<"skip" | "move">("skip");
  const pool = useMemo(() => (overlap === "skip" && busy.size ? matched.filter((p) => !busy.has(p.id)) : matched), [matched, busy, overlap]);
  const rows = useMemo(() => sortRows(buildRows(pool, { ...ctx, closerName: nameOf, territoryName: terrName }), sort), [pool, ctx, nameOf, terrName, sort]);
  const t1 = pool.filter((p) => p.tier === 1).length;
  const lines = describeFilters(filters, { closer: nameOf, territory: terrName });

  // ---- 2. details ------------------------------------------------------------------------------------------
  const month = new Date().toLocaleDateString("en-NZ", { month: "short", year: "numeric" });
  const where = base.filters.area || base.filters.suburb?.split(",")[0] || "";
  const [name, setName] = useState(`${where ? where + " " : ""}${month}`);
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState("");
  const [target, setTarget] = useState("");

  // ---- 3. split + assign -----------------------------------------------------------------------------------
  const [k, setK] = useState(Math.max(1, closers.length));
  const [drafts, setDrafts] = useState<(DraftTerritory & { id: string })[]>([]);
  const [splitFor, setSplitFor] = useState("");
  const poolKey = `${pool.length}:${pool[0]?.id ?? ""}:${pool[pool.length - 1]?.id ?? ""}`;
  const stale = drafts.length > 0 && splitFor !== poolKey;
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  function split() {
    const n = Math.max(1, Math.min(Math.floor(k) || 1, pool.length));
    const run = Date.now();
    const order = new Map(rows.map((r, i) => [r.id, i]));
    setDrafts(splitCampaign(pool, n, name.trim() || "Territory", closers.map((c) => c.id))
      .map((t, i) => ({ ...t, id: `draft-${run}-${i}`, site_ids: [...t.site_ids].sort((a, b) => order.get(a)! - order.get(b)!) })));
    setSplitFor(poolKey);
    setMsg("");
  }
  const setDraft = (id: string, patch: Partial<DraftTerritory>) => setDrafts((ds) => ds.map((d) => (d.id === id ? { ...d, ...patch } : d)));

  async function save() {
    if (!drafts.length || stale) return;
    setSaving(true); setMsg("Saving…");
    const input: CampaignInput = {
      name: name.trim(), tier: campaignTier(filters), area: filters.area ?? null, start_date: start || null, end_date: end || null,
      target_sales: Number(target) || 0, filter: filters, sort: sortToString(sort) || null, view_id: view?.id ?? null,
      overlap: busy.size ? overlap : null,
      territories: drafts.map((d) => ({ name: d.name.trim(), colour: d.colour, polygon: d.polygon, closer_id: d.closer_id, site_ids: d.site_ids })),
    };
    const { data, error } = await sb.rpc("create_campaign", { p: input });
    setSaving(false);
    if (error) return setMsg(error.message);
    const r = data as { campaign_id: string; territories: number; sites: number; moved: number; skipped: number };
    router.push(`/campaigns?created=${r.campaign_id}`);
  }

  // ---- map -------------------------------------------------------------------------------------------------
  const draftColour = useMemo(() => {
    const m = new Map<string, string>();
    if (!stale) for (const d of drafts) for (const id of d.site_ids) m.set(id, d.colour);
    return m;
  }, [drafts, stale]);
  const mapPoints = useMemo(() => pool.map((p) => ({ lat: p.lat, lng: p.lng, colour: draftColour.get(p.id) ?? TIER_COLOUR[p.tier] })), [pool, draftColour]);
  const outline = useMemo(() => (pool.length && (!drafts.length || stale) ? hullPolygon(pool.map((p) => ({ id: p.id, lat: p.lat, lng: p.lng })), false) as GeoJSONPolygon : null), [pool, drafts.length, stale]);
  const mapTerritories = useMemo(() => (drafts.length && !stale
    ? drafts.map((d) => ({ id: d.id, name: d.name, polygon: d.polygon, closer_id: d.closer_id, campaign_id: null, colour: d.colour, preview: true }))
    : outline ? [{ id: `outline-${poolKey}`, name: `${pool.length.toLocaleString()} sites`, polygon: outline, closer_id: null, campaign_id: null, colour: "#1F4D3A", preview: true }] : []),
  [drafts, stale, outline, poolKey, pool.length]);
  const labels = useMemo(() => Object.fromEntries(drafts.map((d) => [d.id, `${d.closer_id ? nameOf.get(d.closer_id) : "Unassigned"} · ${d.site_ids.length.toLocaleString()} sites`])), [drafts, nameOf]);

  const closerSelect = (d: DraftTerritory & { id: string }) => (
    <select aria-label={`Closer for ${d.name}`} value={d.closer_id ?? ""} onChange={(e) => setDraft(d.id, { closer_id: e.target.value || null })}>
      <option value="">— Unassigned —</option>
      {closers.length > 0 && <optgroup label="Closers">{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}</optgroup>}
      {admins.length > 0 && <optgroup label="Admins">{admins.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}</optgroup>}
    </select>);
  const step = (n: number, title: string, done: boolean) => (
    <div className="row" style={{ gap: 8 }}>
      <span style={{ flex: "none", width: 24, height: 24, borderRadius: 99, display: "grid", placeItems: "center", fontSize: 12, fontWeight: 800, background: done ? "var(--green)" : "var(--ivory-2)", color: done ? "var(--ivory)" : "var(--ink)" }}>{n}</span>
      <b style={{ fontSize: 15 }}>{title}</b>
    </div>);
  const box: React.CSSProperties = { border: "1px solid var(--line)", borderRadius: 12, padding: "12px 14px", display: "grid", gap: 10 };
  const assigned = drafts.filter((d) => d.closer_id).length;

  return (
    <div className="terr-layout">
      <div className="terr-map">
        <TerritoryMap territories={mapTerritories} points={mapPoints} editingId={null} drawing={false} onPolygon={() => {}} labels={labels} />
      </div>

      <aside className="panel terr-side" aria-label="Campaign builder">
        <div>
          <div className="eyebrow" style={{ fontSize: 12 }}><Link href="/campaigns">Campaigns</Link> · New campaign</div>
          <h1 style={{ margin: "4px 0 0", fontSize: 26 }}>
            {!ready ? "Loading sites…" : `${pool.length.toLocaleString()} ${pool.length === 1 ? "site" : "sites"}`}
          </h1>
          {ready && <div className="small muted" style={{ marginTop: 4 }}>{t1.toLocaleString()} Tier 1 · {(pool.length - t1).toLocaleString()} Tier 2{busy.size > 0 && overlap === "skip" ? ` · ${busy.size.toLocaleString()} left out (already in a campaign)` : ""}</div>}
        </div>
        {err && <div className="err small">Couldn&apos;t load sites: {err}</div>}

        <section style={box} aria-label="Sites">
          {step(1, "Sites", ready && pool.length > 0)}
          <label className="field">From
            <select value={source} onChange={(e) => { setSource(e.target.value); setDrafts([]); }}>
              <option value="current">The filter you came from</option>
              {views.length > 0 && <optgroup label="Saved views">{views.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</optgroup>}
            </select>
          </label>
          <div className="small" style={{ background: "var(--ivory)", borderRadius: 10, padding: "8px 10px" }}>
            {lines.length ? <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 2 }}>{lines.map((l) => <li key={l}>{l}</li>)}</ul> : <span className="muted">No filter: every site.</span>}
            <div className="muted" style={{ marginTop: 6 }}>
              <a href={`/map?${new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][])}&view=list&sort=${encodeURIComponent(sortToString(sort))}`}>Open in the list</a> to change the filter.
            </div>
          </div>
          {!base.filters.dnk && (
            <label className="row small" style={{ gap: 6, fontWeight: 600 }}>
              <input type="checkbox" checked={leaveOutDnk} onChange={(e) => setLeaveOutDnk(e.target.checked)} /> Leave out do-not-knock sites
            </label>)}
          {busy.size > 0 && (
            <div className="dashed-coral" style={{ padding: "10px 12px", display: "grid", gap: 6 }} role="group" aria-label="Sites already in a campaign">
              <b className="small" style={{ color: "var(--coral-dark)" }}>{busy.size.toLocaleString()} of these {busy.size === 1 ? "is" : "are"} already in a live campaign</b>
              <div className="small muted">{busyCampaigns.join(", ")}</div>
              <label className="row small" style={{ gap: 6 }}><input type="radio" name="overlap" checked={overlap === "skip"} onChange={() => setOverlap("skip")} /> Skip them: they stay in their campaign</label>
              <label className="row small" style={{ gap: 6 }}><input type="radio" name="overlap" checked={overlap === "move"} onChange={() => setOverlap("move")} /> Move them into this campaign</label>
            </div>)}
          <div className="row" style={{ gap: 8, alignItems: "end" }}>
            <label className="field" style={{ flex: 1 }}>Visit in this order
              <select value={sort[0].key} onChange={(e) => setSortStr(`${e.target.value}:${sort[0].dir}`)}>
                {SORTABLE.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </label>
            <label className="field" style={{ width: 130 }}>&nbsp;
              <select aria-label="Direction" value={sort[0].dir} onChange={(e) => setSortStr(`${sort[0].key}:${e.target.value}`)}>
                <option value="desc">Highest first</option><option value="asc">Lowest first</option>
              </select>
            </label>
          </div>
          {sort.length > 1 && <div className="small muted" style={{ marginTop: -4 }}>Then {describeSort(sort.slice(1))}.</div>}
          {ready && rows.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table className="data" style={{ fontSize: 12 }} aria-label="First sites in order">
                <thead><tr><th>#</th><th>Address</th><th className="r">Last knocked</th><th className="r">{COLUMNS.find((c) => c.key === sort[0].key)?.label.replace(/ \(.*\)$/, "")}</th></tr></thead>
                <tbody>
                  {rows.slice(0, 8).map((r, i) => (
                    <tr key={r.id}>
                      <td className="muted num">{i + 1}</td>
                      <td>{r.address ? <b>{shortAddress(r.address, r.suburb)}</b> : <span className="muted">{addresses ? "—" : "Loading address…"}</span>}
                        <div className="muted">{r.suburb} · {STATUS_LABEL[r.status] ?? r.status}</div></td>
                      <td className="r num" style={{ whiteSpace: "nowrap" }}>{fmtDay(r.door)}</td>
                      <td className="r num">{sortValue(sort[0].key, r)}</td>
                    </tr>))}
                </tbody>
              </table>
              {rows.length > 8 && <div className="small muted" style={{ padding: "6px 0 0" }}>…and {(rows.length - 8).toLocaleString()} more.</div>}
            </div>)}
          {ready && pool.length === 0 && <div className="small muted">No sites match. Change the filter in the list, or pick another view.</div>}
        </section>

        <section style={box} aria-label="Details">
          {step(2, "Name and dates", Boolean(name.trim()))}
          <label className="field">Campaign name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div className="row" style={{ gap: 8 }}>
            <label className="field" style={{ flex: 1 }}>Start<input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label className="field" style={{ flex: 1 }}>End<input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></label>
          </div>
          <label className="field">Target sales<input type="number" min={0} inputMode="numeric" placeholder="e.g. 5" value={target} onChange={(e) => setTarget(e.target.value)} /></label>
          <div className="small muted" style={{ marginTop: -4 }}>No end date = live until you set one. Sites in a live campaign aren&apos;t taken by another without asking.</div>
        </section>

        <section style={box} aria-label="Territories and closers">
          {step(3, "Territories and closers", drafts.length > 0 && !stale && assigned === drafts.length)}
          <div className="row" style={{ gap: 8, alignItems: "end" }}>
            <label className="field" style={{ width: 120 }}>Territories<input type="number" min={1} max={Math.max(1, pool.length)} value={k} onChange={(e) => setK(Number(e.target.value))} /></label>
            <button className="btn primary" onClick={split} disabled={!ready || pool.length === 0}>{drafts.length ? "Split again" : "Split"}</button>
          </div>
          <div className="small muted" style={{ marginTop: -4 }}>
            {closers.length ? `${closers.length} active ${closers.length === 1 ? "closer" : "closers"}.` : <>No active closers yet (add them on <Link href="/team">Team</Link>).</>} Splits into areas of about the same number of sites{pool.length && k ? ` (~${Math.round(pool.length / Math.max(1, Math.min(k, pool.length))).toLocaleString()} each)` : ""}; one closer each.
          </div>
          {stale && <div className="small err">The sites changed: split again.</div>}
          {drafts.length > 0 && !stale && (
            <div style={{ display: "grid", gap: 8 }}>
              {drafts.map((d) => (
                <div key={d.id} className={d.closer_id ? "" : "dashed-coral"} style={{ border: d.closer_id ? "1px solid var(--line)" : undefined, borderRadius: 12, padding: "10px 12px", display: "grid", gap: 8 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="dot" style={{ background: d.colour, borderRadius: 3 }} />
                    <input aria-label="Territory name" value={d.name} onChange={(e) => setDraft(d.id, { name: e.target.value })} style={{ flex: 1, minHeight: 32, padding: "4px 8px", fontWeight: 700 }} />
                    <span className="small muted num" style={{ whiteSpace: "nowrap" }}>{d.site_ids.length.toLocaleString()} sites</span>
                  </div>
                  {closerSelect(d)}
                </div>))}
            </div>)}
        </section>

        {msg && <div className="small" role="status" style={{ background: /Saving/.test(msg) ? "var(--green-soft)" : "var(--coral-soft)", borderRadius: 10, padding: "10px 12px" }}>{msg}</div>}
        <button className="btn coral lg block" onClick={save} disabled={saving || !drafts.length || stale || !name.trim()}>
          {drafts.length && !stale ? `Create campaign · ${pool.length.toLocaleString()} sites, ${drafts.length} ${drafts.length === 1 ? "territory" : "territories"}` : "Create campaign"}
        </button>
        {drafts.length > 0 && !stale && assigned < drafts.length && <div className="small muted" style={{ marginTop: -8 }}>{drafts.length - assigned} {drafts.length - assigned === 1 ? "territory has" : "territories have"} no closer yet: you can assign later on Territories.</div>}
      </aside>
    </div>
  );
}

function sortValue(k: ColKey, r: ReturnType<typeof buildRows>[number]): React.ReactNode {
  const c = COLUMNS.find((x) => x.key === k)!;
  const v = c.csv(r);
  if (v == null || v === "") return <span className="muted">—</span>;
  return typeof v === "number" ? v.toLocaleString() : v;
}
