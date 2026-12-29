"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import {
  applyFilters, computeMetrics, FILTER_KEYS, filtersToParams, needsAddresses, parseAddresses, parseExtras, parseFilters, parsePoints,
  type MapFilters, type MapPoint, type SiteExtra,
} from "@/lib/points";
import { uniqueSuburbs } from "@/lib/address";
import { buildRows, colsToString, DEFAULT_SORT, parseCols, parseSort, rowsToCsv, sortRows, sortToString, type ColKey, type SortKey } from "@/lib/listColumns";
import { summarise } from "@/lib/summary";
import { stateFromParams } from "@/lib/views";
import { SCORE_DEFAULTS } from "@/lib/score";
import { downloadText } from "@/lib/csv";
import { nzd } from "@/lib/finance";
import { pointInRing } from "@/lib/territory";
import { SITE_STATUSES, STATUS_LABEL, type Profile, type Settings, type SiteRow, type Territory } from "@/lib/types";
import Filters from "./Filters";
import HoverCard from "./HoverCard";
import SitePanel from "./SitePanel";
import BulkBar from "./BulkBar";
import type { HeatLayer, MapHandle } from "./LeafletMap";
import { HEAT_COLOURS, HEAT_NONE, heatBands, SELECTED, STATUS_LEGEND, statusKey, TIER_COLOUR } from "./colours";
import { knockSettings } from "@/lib/knock";
import ListView from "@/components/list/ListView";
import SummaryBar from "@/components/list/SummaryBar";
import Compare from "@/components/list/Compare";
import ViewMenu from "@/components/list/ViewMenu";

const LeafletMap = dynamic(() => import("./LeafletMap"), { ssr: false, loading: () => <div className="empty">Loading map…</div> });

export default function MapApp({ settings, closers, territories, meId }: { settings: Settings; closers: Profile[]; territories: Territory[]; meId: string }) {
  const sb = supabaseBrowser();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [points, setPoints] = useState<MapPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [version, setVersion] = useState(0);
  const [extras, setExtras] = useState<Map<string, SiteExtra> | null>(null);
  const [addresses, setAddresses] = useState<Map<string, string> | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [lasso, setLasso] = useState(false);
  const [comparing, setComparing] = useState<string[] | null>(null);
  const [hover, setHover] = useState<{ p: MapPoint; x: number; y: number } | null>(null);
  const [addr, setAddr] = useState<Record<string, string>>({});
  const [people, setPeople] = useState<{ id: string; name: string | null; email: string | null }[]>([]);
  const handle = useRef<MapHandle | null>(null);
  const byId = useRef(new Map<string, MapPoint>());
  const clicked = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  // the page fills the viewport below whatever sits above it (admin search bar; the nav too on a phone)
  useLayoutEffect(() => {
    const measure = () => { if (root.current) setTop(Math.max(0, root.current.getBoundingClientRect().top + window.scrollY)); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // ---- URL state ----
  const filters: MapFilters = useMemo(() => parseFilters(sp), [sp]);
  const view = sp.get("view") === "list" ? "list" : "map";
  const sortParam = sp.get("sort");
  const sort: SortKey[] = useMemo(() => { const s = parseSort(sortParam); return s.length ? s : DEFAULT_SORT; }, [sortParam]);
  const colsParam = sp.get("cols");
  const cols = useMemo(() => parseCols(colsParam), [colsParam]);
  const heatOn = sp.get("heat") === "1";
  // Colour by: Tier (default) or Status (latest outcome); the surplus heatmap replaces either while it's on
  const colourBy: "tier" | "status" = !heatOn && sp.get("colour") === "status" ? "status" : "tier";
  const focused = sp.get("site");

  /**
   * Write the URL state. history.replaceState (which Next's router syncs into useSearchParams) instead of
   * router.replace: the page's server component doesn't read the query, so a server round trip per click only made
   * every chip and checkbox lag a second or more behind the click.
   */
  const writeUrl = useCallback((p: URLSearchParams) => {
    window.history.replaceState(null, "", `${pathname}${p.size ? "?" + p : ""}`);
  }, [pathname]);
  /** change some query params, keep the rest (read from the live URL: useSearchParams can lag a quick second click) */
  const setQuery = useCallback((patch: Record<string, string | null | undefined>) => {
    const p = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
    writeUrl(p);
  }, [writeUrl]);
  // set by a filter change: once the new filter is applied, close the site panel if the open site is no longer shown
  const recheckFocus = useRef(false);
  /** apply the filters the caller changed (vs. what it rendered with) onto the live URL, so fast clicks never undo each other */
  const setFilters = useCallback((f: MapFilters) => {
    recheckFocus.current = true;
    const p = new URLSearchParams(window.location.search);
    const cur = parseFilters(p);
    for (const k of FILTER_KEYS) if ((f[k] || undefined) !== (filters[k] || undefined)) cur[k] = f[k] || undefined;
    for (const k of FILTER_KEYS) p.delete(k);
    filtersToParams(cur, p);
    writeUrl(p);
  }, [writeUrl, filters]);
  const openSite = useCallback((id: string | null) => setQuery({ site: id }), [setQuery]);

  // ---- data ----
  useEffect(() => {
    (async () => {
      const { data, error } = await sb.rpc("map_points");
      if (error) { setLoadErr(error.message); setLoading(false); return; }
      const pts = parsePoints(data as unknown[][]);
      byId.current = new Map(pts.map((p) => [p.id, p]));
      setPoints(pts); setLoading(false);
    })();
  }, [sb]);
  const loadStats = useCallback(async () => {
    const { data, error } = await sb.rpc("site_lead_stats");
    if (!error) setExtras(parseExtras((data ?? []) as unknown[][]));
  }, [sb]);
  useEffect(() => { loadStats(); }, [loadStats]);
  // everyone's name (inactive closers too) for "Visited by"
  useEffect(() => {
    sb.from("profiles").select("id,name,email").then(({ data }: { data: { id: string; name: string | null; email: string | null }[] | null }) => setPeople(data ?? []));
  }, [sb]);
  // addresses only when something needs them (list view, the street filter)
  const wantAddresses = view === "list" || needsAddresses(filters);
  const addrLoading = useRef(false);
  useEffect(() => {
    if (!wantAddresses || addresses || addrLoading.current) return;
    addrLoading.current = true;
    sb.rpc("site_addresses").then(({ data, error }: { data: unknown; error: { message: string } | null }) => {
      addrLoading.current = false;
      if (error) setLoadErr(error.message); else setAddresses(parseAddresses((data ?? []) as unknown[][]));
    });
  }, [wantAddresses, addresses, sb]);

  // live updates: new activities and leads change status / lead flags without a reload
  useEffect(() => {
    let pending = false, stats = false;
    const bump = (withStats = false) => {
      stats ||= withStats;
      if (!pending) {
        pending = true;
        setTimeout(() => { pending = false; setVersion((v) => v + 1); if (stats) { stats = false; loadStats(); } }, 3000);
      }
    };
    const ch = sb.channel("map-live")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "activities" }, (m: { new: unknown }) => {
        const a = m.new as { site_id: string; type: string; created_at: string; recorded_at: string | null; closer_id: string | null;
          distance_m: number | null; distance_ref: "house" | "site" | null; gps_accuracy: number | null };
        const p = byId.current.get(a.site_id);
        if (!p) return;
        if (a.type !== "admin_note" && !(a.type === "flyer_delivered" && p.status !== "new")) p.status = a.type;
        if (a.type === "no_hawkers") p.dnk = true;
        p.last = Date.parse(a.created_at) / 1000;
        if (a.closer_id && !["flyer_delivered", "admin_note", "override"].includes(a.type)) p.lastDoor = p.last;
        // latest visit (same rule as migration 21: a flyer never replaces a door outcome)
        if (a.closer_id && a.type !== "admin_note" && a.type !== "override") {
          const at = Date.parse(a.recorded_at ?? a.created_at) / 1000, rank = (t: string) => (t === "flyer_delivered" ? 0 : 1);
          const cur = p.visit;
          if (!cur || rank(cur.type) < rank(a.type) || (rank(cur.type) === rank(a.type) && at >= cur.at))
            p.visit = { type: a.type, at, closer: a.closer_id, m: a.distance_m == null ? null : Math.round(a.distance_m), ref: a.distance_ref, acc: a.gps_accuracy == null ? null : Math.round(a.gps_accuracy) };
        }
        bump(a.type !== "flyer_delivered" && a.type !== "admin_note");
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "leads" }, (m: { new: unknown }) => {
        const p = byId.current.get((m.new as { site_id: string }).site_id);
        if (p) { p.hasLead = true; bump(true); }
      })
      .subscribe();
    return () => { sb.removeChannel(ch); };
  }, [sb, loadStats]);

  // ---- derived ----
  // per-site finance + deal score from the live Settings: once per load, not per render
  const metrics = useMemo(() => computeMetrics(points, settings), [points, settings]);
  const territoryCloser = useMemo(() => new Map(territories.map((t) => [t.id, t.closer_id])), [territories]);
  const knock = useMemo(() => knockSettings(settings), [settings]);
  const ctx = useMemo(() => ({ metrics, extras: extras ?? undefined, addresses: addresses ?? undefined, territoryCloser, knock }), [metrics, extras, addresses, territoryCloser, knock]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const visible = useMemo(() => applyFilters(points, filters, ctx), [points, filters, ctx, version]);
  const suburbs = useMemo(() => uniqueSuburbs(points.map((p) => p.suburb)), [points]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tags = useMemo(() => Array.from(new Set(points.flatMap((p) => p.tags))).sort(), [points, version]);
  // live chip counts: sites per tier under every other filter
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tierCounts = useMemo(() => {
    if (loading) return null;
    const pts = applyFilters(points, { ...filters, tier: undefined }, ctx);
    let t1 = 0;
    for (const p of pts) if (p.tier === 1) t1++;
    return { t1, t2: pts.length - t1 };
  }, [points, filters, ctx, version, loading]);
  const summary = useMemo(() => summarise(visible, metrics, extras ?? undefined), [visible, metrics, extras]);
  const names = useMemo(() => ({
    closerName: new Map([...people, ...closers].map((c) => [c.id, c.name || c.email || c.id])),
    territoryName: new Map(territories.map((t) => [t.id, t.name])),
  }), [closers, territories, people]);
  const nameOf = useCallback((id: string | null) => (id ? names.closerName.get(id) ?? "Closer" : "QR page"), [names]);
  // sites per legend entry under the current filters (Colour by: Status legend)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const statusCounts = useMemo(() => {
    if (colourBy !== "status") return null;
    const c = new Map<string, number>();
    for (const p of visible) { const k = statusKey(p.status); c.set(k, (c.get(k) ?? 0) + 1); }
    return c;
  }, [colourBy, visible, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (view === "list" ? sortRows(buildRows(visible, { ...ctx, ...names }), sort) : []), [view, visible, ctx, names, sort, version]);
  const heatLo = Number(settings.score_net_lo ?? SCORE_DEFAULTS.score_net_lo), heatHi = Number(settings.score_net_hi ?? SCORE_DEFAULTS.score_net_hi);
  const heat: HeatLayer | null = useMemo(() => (heatOn ? { net: new Map([...metrics].map(([id, m]) => [id, m.net])), lo: heatLo, hi: heatHi } : null), [heatOn, metrics, heatLo, heatHi]);
  const streetPending = Boolean(filters.street) && !addresses;
  // sites a draft filter would show (the filters drawer's Apply button)
  const countFor = useCallback((f: MapFilters) => (loading ? null : applyFilters(points, f, ctx).length), [loading, points, ctx]);

  // a filter change that hides the open site clears the panel (and drops site= from the URL). Waits for data the
  // filter needs (addresses for a street, lead stats for source / never knocked) so it never closes on a half-applied filter.
  useEffect(() => {
    if (!recheckFocus.current || loading) return;
    if (streetPending || ((filters.source || filters.never) && !extras)) return;
    recheckFocus.current = false;
    if (focused && !visible.some((p) => p.id === focused)) setQuery({ site: null });
  }, [visible, focused, loading, streetPending, filters, extras, setQuery]);

  // back from the list: the map was display:none, so Leaflet must re-measure before tiles and markers draw right
  useEffect(() => { if (view === "map") handle.current?.invalidate(); }, [view]);

  // deep links (site=, global search): fly to a site that wasn't just clicked on the map
  useEffect(() => {
    if (!focused || !points.length || view !== "map") return;
    if (clicked.current === focused) { clicked.current = null; return; }
    const p = byId.current.get(focused);
    if (p) handle.current?.flyTo(p.lat, p.lng);
  }, [focused, points.length, view]);
  // a street / suburb link from search: fit the map to what's shown once
  const fitKey = view === "map" && !focused && (filters.street || filters.suburb) ? `${filters.street}|${filters.suburb}|${visible.length}` : "";
  useEffect(() => { if (fitKey && visible.length) handle.current?.fitTo(visible); }, [fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const onHover = useCallback(async (p: MapPoint | null, x: number, y: number) => {
    setHover(p ? { p, x, y } : null);
    if (p && !addr[p.id] && !addresses?.get(p.id)) {
      const { data } = await sb.from("sites").select("address").eq("site_id", p.id).maybeSingle();
      if (data) setAddr((a) => ({ ...a, [p.id]: data.address }));
    }
  }, [sb, addr, addresses]);

  function onLasso(ring: [number, number][]) {
    const closed = [...ring, ring[0]];
    const hit = visible.filter((p) => pointInRing(p.lng, p.lat, closed)).map((p) => p.id);
    setSelected((s) => new Set([...s, ...hit]));
    setLasso(false);
  }

  function onSiteChanged(id: string, patch: Partial<SiteRow>) {
    const p = byId.current.get(id);
    if (!p) return;
    if ("assigned_closer" in patch) p.closer = patch.assigned_closer ?? null;
    if ("territory_id" in patch) p.territory = patch.territory_id ?? null;
    if ("do_not_knock" in patch) p.dnk = Boolean(patch.do_not_knock);
    if ("status" in patch && patch.status) p.status = patch.status;
    if ("tags" in patch && patch.tags) p.tags = patch.tags;
    setVersion((v) => v + 1);
  }

  function exportCsv() {
    downloadText(`sites-${new Date().toISOString().slice(0, 10)}.csv`, rowsToCsv(rows, cols));
  }

  const target = selected.size ? [...selected] : visible.map((p) => p.id);
  const campaignHref = useMemo(() => {
    const p = filtersToParams(filters);
    if (sortParam) p.set("sort", sortParam);
    return `/campaigns/new${p.size ? "?" + p : ""}`;
  }, [filters, sortParam]);
  const canCompare = selected.size >= 2 && selected.size <= 3;
  const actions = (
    <>
      <div className="spread" style={{ flexWrap: "wrap", gap: 8 }}>
        <div className="small">{loading ? <b>Loading sites…</b> : <><b>{visible.length.toLocaleString()} sites</b> shown{selected.size > 0 && <> · <b style={{ color: "var(--coral-dark)" }}>{selected.size.toLocaleString()} selected</b></>}</>}
          {streetPending && <span className="muted"> · loading addresses…</span>}</div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {view === "map" && <button className={`btn sm ${lasso ? "coral" : ""}`} onClick={() => setLasso(!lasso)}>{lasso ? "Draw around sites…" : "Lasso"}</button>}
          <button className="btn sm" onClick={() => setSelected(new Set(visible.map((p) => p.id)))}>Select filtered</button>
          {selected.size > 0 && <button className="btn sm" onClick={() => setSelected(new Set())}>Clear</button>}
          <button className={`btn sm ${canCompare ? "primary" : ""}`} disabled={!canCompare} onClick={() => setComparing([...selected])}
            title="Select 2 or 3 sites to compare them side by side">Compare{selected.size > 0 && selected.size <= 3 ? ` (${selected.size})` : ""}</button>
          <a className="btn sm" href={campaignHref} title="Make a campaign from the sites this filter shows, in this sort order: split into territories and give each a closer">Create campaign</a>
          {view === "map" && <>
            <button className="btn sm" onClick={() => handle.current?.fitTo(visible)}>Zoom to</button>
            <div role="group" aria-label="Colour by" className="row" style={{ gap: 0, border: "1px solid var(--line-2)", borderRadius: 99, overflow: "hidden", alignItems: "center" }}>
              <span className="small muted" style={{ padding: "0 8px 0 12px", fontWeight: 700 }}>Colour by</span>
              {(["tier", "status"] as const).map((c) => {
                const on = !heatOn && colourBy === c;
                return (
                  <button key={c} type="button" aria-pressed={on} onClick={() => setQuery({ colour: c === "status" ? "status" : null, heat: null })}
                    title={c === "status" ? "Colour sites by their latest outcome" : "Colour sites by tier"}
                    style={{ border: 0, height: 32, padding: "0 12px", cursor: "pointer", fontWeight: 700, fontSize: 13, background: on ? "var(--green)" : "var(--white)", color: on ? "var(--ivory)" : "var(--ink)" }}>
                    {c === "tier" ? "Tier" : "Status"}
                  </button>);
              })}
            </div>
            <button className={`btn sm ${heatOn ? "primary" : ""}`} aria-pressed={heatOn} onClick={() => setQuery({ heat: heatOn ? null : "1" })}
              title="Colour sites by net weekly surplus (after running costs)">Surplus heatmap</button>
          </>}
        </div>
      </div>
      <BulkBar ids={target} usingSelection={selected.size > 0} closers={closers} territories={territories}
        statuses={SITE_STATUSES.map((s) => [s, STATUS_LABEL[s]])} meId={meId}
        onApplied={(patch) => { target.forEach((id) => onSiteChanged(id, patch)); }} />
    </>
  );
  const bands = heatBands(heatLo, heatHi);

  return (
    <div ref={root} className="map-page" style={{ display: "flex", flexDirection: "column", height: `calc(100vh - ${top}px)` }}>
      <div className="fbar">
        <div role="group" aria-label="Map or list" className="row" style={{ gap: 0, border: "1px solid var(--line-2)", borderRadius: 99, overflow: "hidden", flex: "none" }}>
          {(["map", "list"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setQuery({ view: v === "map" ? null : "list" })}
              style={{ border: 0, height: 38, padding: "0 16px", cursor: "pointer", fontWeight: 700, background: view === v ? "var(--green)" : "var(--white)", color: view === v ? "var(--ivory)" : "var(--ink)" }}>
              {v === "map" ? "Map" : "List"}
            </button>))}
        </div>
        <Filters f={filters} set={setFilters} suburbs={suburbs} territories={territories} closers={closers} tags={tags} counts={tierCounts} countFor={countFor} />
        <span style={{ flex: 1 }} />
        <ViewMenu state={stateFromParams(sp)} canShare />
      </div>
      <SummaryBar s={summary} statsLoaded={extras != null} />

      <div className="map-main">
        <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
          {view === "map" && (
            <div className="card toolbar map-toolbar">
              {actions}
            </div>)}
          {loadErr && <div className="card pad err" style={{ position: "absolute", top: 130, left: 16, zIndex: 1000 }}>Couldn&apos;t load sites: {loadErr}</div>}
          {/* kept mounted for a fast switch back, but fully hidden in list view (no zoom buttons or credit over the table) */}
          <div className="map-canvas" hidden={view === "list"}>
            <LeafletMap points={points} visible={visible} selected={selected} focused={focused} territories={territories}
              lasso={lasso} onLasso={onLasso} onHover={onHover} heat={heat} colourBy={colourBy} version={colourBy === "status" ? version : 0}
              onClick={(p) => { clicked.current = p.id; openSite(p.id); }} handleRef={handle} />
          </div>
          {view === "map" && (
            <div className="map-legend" style={colourBy === "status" && !heat ? { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(132px, 1fr))", gap: "4px 12px", width: "min(600px, calc(100% - 70px))" } : undefined}>
              {colourBy === "status" && !heat ? <>
                {STATUS_LEGEND.map((e) => (
                  <span key={e.key} title={`${(statusCounts?.get(e.key) ?? 0).toLocaleString()} sites shown`}>
                    <span className="dot" style={{ background: e.colour }} />{e.label}
                    <span className="muted num">{(statusCounts?.get(e.key) ?? 0).toLocaleString()}</span>
                  </span>))}
              </> : heat ? <>
                <span><span className="dot" style={{ background: HEAT_COLOURS[0] }} />Under {nzd(bands[0])}</span>
                {[1, 2, 3].map((i) => <span key={i}><span className="dot" style={{ background: HEAT_COLOURS[i] }} />{nzd(bands[i - 1])}–{nzd(bands[i])}</span>)}
                <span><span className="dot" style={{ background: HEAT_COLOURS[4] }} />{nzd(bands[3])}+ /wk</span>
                <span><span className="dot" style={{ background: HEAT_NONE }} />No figure</span>
              </> : <>
                <span><span className="dot" style={{ background: TIER_COLOUR[1] }} />Tier 1</span>
                <span><span className="dot" style={{ background: TIER_COLOUR[2] }} />Tier 2</span>
              </>}
              <span><span className="dot" style={{ background: SELECTED }} />Selected</span>
            </div>)}
          {view === "map" && hover && <HoverCard p={hover.p} x={hover.x} y={hover.y} address={addr[hover.p.id] ?? addresses?.get(hover.p.id)} settings={settings} score={metrics.get(hover.p.id)?.score} name={nameOf} />}
          {view === "list" && (
            <div className="list-pane">
              <div style={{ padding: "8px 16px", background: "var(--white)", borderBottom: "1px solid var(--line)" }}>{actions}</div>
              <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
                {!addresses && <div className="small muted" style={{ padding: "6px 16px", flex: "none" }}>Loading addresses…</div>}
                <ListView rows={rows} cols={cols} sort={sort} selected={selected} setSelected={setSelected} focused={focused}
                  onSort={(s) => setQuery({ sort: sortToString(s) || null })}
                  onCols={(c: ColKey[]) => setQuery({ cols: colsToString(c) })}
                  onOpen={(id) => openSite(id)} onExport={exportCsv} exporting={false} knock={knock} />
              </div>
            </div>)}
        </div>
        <div className={`map-side ${focused ? "" : "no-site"} ${view === "list" ? "in-list" : ""}`}>
          {focused
            ? <SitePanel siteId={focused} settings={settings} closers={closers} territories={territories} meId={meId}
                onClose={() => openSite(null)} onChanged={(patch) => onSiteChanged(focused, patch)} />
            : <aside className="panel">
                <div>
                  <div className="eyebrow" style={{ fontSize: 12 }}>Selected site</div>
                  <h1 style={{ margin: "4px 0 0" }}>No site selected</h1>
                  <div style={{ fontSize: 13, color: "var(--ink-2)", marginTop: 6 }}>
                    {view === "map" ? "Hover a site for its numbers. Click one to see the plan, status, activity and offer." : "Click a row to see the plan, status, activity and offer."}
                  </div>
                </div>
                {tierCounts && <div className="kv">
                  <div>Shown</div><div className="num">{visible.length.toLocaleString()}</div>
                  <div>Tier 1</div><div className="num">{tierCounts.t1.toLocaleString()}</div>
                  <div>Tier 2</div><div className="num">{tierCounts.t2.toLocaleString()}</div>
                  <div>Selected</div><div className="num">{selected.size.toLocaleString()}</div>
                </div>}
                <div className="small muted">{view === "map" ? "Lasso or Select filtered" : "Tick rows or Select filtered"}, then use Bulk action to assign, set status or add to a mailer batch. Tick 2 or 3 sites to compare them.</div>
              </aside>}
        </div>
      </div>
      {comparing && <Compare ids={comparing.slice(0, 3)} settings={settings} onClose={() => setComparing(null)} onOpen={(id) => openSite(id)} />}
    </div>
  );
}
