"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { applyFilters, FILTER_KEYS, parsePoints, type MapFilters, type MapPoint } from "@/lib/points";
import { pointInRing } from "@/lib/territory";
import { SITE_STATUSES, STATUS_LABEL, type Profile, type Settings, type SiteRow, type Territory } from "@/lib/types";
import Filters from "./Filters";
import HoverCard from "./HoverCard";
import SitePanel from "./SitePanel";
import BulkBar from "./BulkBar";
import type { MapHandle } from "./LeafletMap";
import { SELECTED, TIER_COLOUR } from "./colours";

const LeafletMap = dynamic(() => import("./LeafletMap"), { ssr: false, loading: () => <div className="empty">Loading map…</div> });

export default function MapApp({ settings, closers, territories, meId }: { settings: Settings; closers: Profile[]; territories: Territory[]; meId: string }) {
  const sb = supabaseBrowser();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [points, setPoints] = useState<MapPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [lasso, setLasso] = useState(false);
  const [hover, setHover] = useState<{ p: MapPoint; x: number; y: number } | null>(null);
  const [addr, setAddr] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ site_id: string; address: string; suburb: string; lat: number; lon: number }[]>([]);
  const handle = useRef<MapHandle | null>(null);
  const byId = useRef(new Map<string, MapPoint>());

  const filters: MapFilters = useMemo(() => Object.fromEntries(FILTER_KEYS.map((k) => [k, sp.get(k) ?? undefined]).filter(([, v]) => v)), [sp]);
  const focused = sp.get("site");
  const setParams = useCallback((f: MapFilters, site: string | null = focused) => {
    const p = new URLSearchParams();
    for (const k of FILTER_KEYS) if (f[k]) p.set(k, f[k] as string);
    if (site) p.set("site", site);
    router.replace(`${pathname}${p.size ? "?" + p : ""}`, { scroll: false });
  }, [router, pathname, focused]);

  // load all points once
  useEffect(() => {
    (async () => {
      const { data, error } = await sb.rpc("map_points");
      if (error) { setLoadErr(error.message); setLoading(false); return; }
      const pts = parsePoints(data as unknown[][]);
      byId.current = new Map(pts.map((p) => [p.id, p]));
      setPoints(pts); setLoading(false);
    })();
  }, [sb]);

  // live updates: new activities and leads change status / lead flags without a reload
  useEffect(() => {
    let pending = false;
    const bump = () => { if (!pending) { pending = true; setTimeout(() => { pending = false; setVersion((v) => v + 1); }, 3000); } };
    const ch = sb.channel("map-live")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "activities" }, (m: { new: unknown }) => {
        const a = m.new as { site_id: string; type: string; created_at: string };
        const p = byId.current.get(a.site_id);
        if (!p) return;
        if (a.type !== "admin_note" && !(a.type === "flyer_delivered" && p.status !== "new")) p.status = a.type;
        if (a.type === "no_hawkers") p.dnk = true;
        p.last = Date.parse(a.created_at) / 1000;
        bump();
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "leads" }, (m: { new: unknown }) => {
        const p = byId.current.get((m.new as { site_id: string }).site_id);
        if (p) { p.hasLead = true; bump(); }
      })
      .subscribe();
    return () => { sb.removeChannel(ch); };
  }, [sb]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const visible = useMemo(() => applyFilters(points, filters), [points, filters, version]);
  const suburbs = useMemo(() => Array.from(new Set(points.map((p) => p.suburb))).sort(), [points]);
  // live chip counts: sites per tier under every other filter
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tierCounts = useMemo(() => {
    if (loading) return null;
    const pts = applyFilters(points, { ...filters, tier: undefined });
    let t1 = 0;
    for (const p of pts) if (p.tier === 1) t1++;
    return { t1, t2: pts.length - t1 };
  }, [points, filters, version, loading]);

  const onHover = useCallback(async (p: MapPoint | null, x: number, y: number) => {
    setHover(p ? { p, x, y } : null);
    if (p && !addr[p.id]) {
      const { data } = await sb.from("sites").select("address").eq("site_id", p.id).maybeSingle();
      if (data) setAddr((a) => ({ ...a, [p.id]: data.address }));
    }
  }, [sb, addr]);

  async function search(v: string) {
    setQ(v);
    if (v.trim().length < 3) return setResults([]);
    const { data } = await sb.rpc("search_sites", { q: v.trim() });
    setResults(data ?? []);
  }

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
    setVersion((v) => v + 1);
  }

  const target = selected.size ? [...selected] : visible.map((p) => p.id);
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", padding: "16px 24px", background: "var(--white)", borderBottom: "1px solid var(--line)", position: "relative", zIndex: 1100 }}>
        <div style={{ position: "relative", flex: "1 1 280px" }}>
          <label htmlFor="map-q" style={{ position: "absolute", left: -9999 }}>Search address or suburb</label>
          <input id="map-q" placeholder="Search address or suburb" value={q} onChange={(e) => search(e.target.value)}
            style={{ height: 44, borderRadius: 10, padding: "0 14px", fontSize: 15, background: "var(--ivory)" }} />
          {results.length > 0 && (
            <div className="card" style={{ position: "absolute", top: 50, left: 0, right: 0, zIndex: 1200, maxHeight: 320, overflowY: "auto", boxShadow: "var(--shadow)" }}>
              {results.map((r) => (
                <button key={r.site_id} className="btn ghost" style={{ width: "100%", justifyContent: "flex-start", textAlign: "left", borderRadius: 0, fontWeight: 400 }}
                  onClick={() => { handle.current?.flyTo(r.lat, r.lon); setParams(filters, r.site_id); setResults([]); setQ(r.address); }}>
                  <span><b>{r.address}</b><br /><span className="small muted">{r.suburb}</span></span>
                </button>))}
            </div>)}
        </div>
        <Filters f={filters} set={(f) => setParams(f)} suburbs={suburbs} territories={territories} closers={closers} counts={tierCounts} />
      </div>

      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
          <div className="card toolbar" style={{ position: "absolute", top: 16, left: 16, right: 64, zIndex: 900, padding: "8px 12px", borderRadius: 12, boxShadow: "0 1px 4px rgba(20,35,28,.12)", maxWidth: 760 }}>
            <div className="spread" style={{ flexWrap: "wrap", gap: 8 }}>
              <div className="small">{loading ? <b>Loading sites…</b> : <><b>{visible.length.toLocaleString()} sites</b> shown{selected.size > 0 && <> · <b style={{ color: "var(--coral-dark)" }}>{selected.size.toLocaleString()} selected</b></>}</>}</div>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                <button className={`btn sm ${lasso ? "coral" : ""}`} onClick={() => setLasso(!lasso)}>{lasso ? "Draw around sites…" : "Lasso"}</button>
                <button className="btn sm" onClick={() => setSelected(new Set(visible.map((p) => p.id)))}>Select filtered</button>
                {selected.size > 0 && <button className="btn sm" onClick={() => setSelected(new Set())}>Clear</button>}
                <button className="btn sm" onClick={() => handle.current?.fitTo(visible)}>Zoom to</button>
              </div>
            </div>
            <BulkBar ids={target} usingSelection={selected.size > 0} closers={closers} territories={territories}
              statuses={SITE_STATUSES.map((s) => [s, STATUS_LABEL[s]])} meId={meId}
              onApplied={(patch) => { target.forEach((id) => onSiteChanged(id, patch)); }} />
          </div>
          {loadErr && <div className="card pad err" style={{ position: "absolute", top: 130, left: 16, zIndex: 900 }}>Couldn&apos;t load sites: {loadErr}</div>}
          <LeafletMap points={points} visible={visible} selected={selected} focused={focused} territories={territories}
            lasso={lasso} onLasso={onLasso} onHover={onHover} onClick={(p) => setParams(filters, p.id)} handleRef={handle} />
          <div className="map-legend">
            <span><span className="dot" style={{ background: TIER_COLOUR[1] }} />Tier 1</span>
            <span><span className="dot" style={{ background: TIER_COLOUR[2] }} />Tier 2</span>
            <span><span className="dot" style={{ background: SELECTED }} />Selected</span>
          </div>
          {hover && <HoverCard p={hover.p} x={hover.x} y={hover.y} address={addr[hover.p.id]} settings={settings} />}
        </div>
        <div style={{ flex: "0 0 380px", minWidth: 0, position: "relative", zIndex: 950 }}>
          {focused
            ? <SitePanel siteId={focused} settings={settings} closers={closers} territories={territories} meId={meId}
                onClose={() => setParams(filters, null)} onChanged={(patch) => onSiteChanged(focused, patch)} />
            : <aside className="panel">
                <div>
                  <div className="eyebrow" style={{ fontSize: 12 }}>Selected site</div>
                  <h1 style={{ margin: "4px 0 0" }}>No site selected</h1>
                  <div style={{ fontSize: 13, color: "var(--ink-2)", marginTop: 6 }}>Hover a site for its numbers. Click one to see the plan, status, activity and offer.</div>
                </div>
                {tierCounts && <div className="kv">
                  <div>Shown</div><div className="num">{visible.length.toLocaleString()}</div>
                  <div>Tier 1</div><div className="num">{tierCounts.t1.toLocaleString()}</div>
                  <div>Tier 2</div><div className="num">{tierCounts.t2.toLocaleString()}</div>
                  <div>Selected</div><div className="num">{selected.size.toLocaleString()}</div>
                </div>}
                <div className="small muted">Lasso or Select filtered, then use Bulk action to assign, set status or add to a mailer batch.</div>
              </aside>}
        </div>
      </div>
    </div>
  );
}
