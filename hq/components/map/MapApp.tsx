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
  const stats = useMemo(() => ({ t1: visible.filter((p) => p.tier === 1).length, t2: visible.filter((p) => p.tier === 2).length }), [visible]);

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
    <div style={{ display: "grid", gridTemplateColumns: "250px 1fr", height: "100vh" }}>
      <div style={{ padding: 14, overflowY: "auto", borderRight: "1px solid var(--line)", background: "var(--white)" }}>
        <h2 style={{ marginBottom: 10 }}>Sites</h2>
        <div style={{ position: "relative", marginBottom: 12 }}>
          <input placeholder="Search address or suburb" value={q} onChange={(e) => search(e.target.value)} />
          {results.length > 0 && (
            <div className="card" style={{ position: "absolute", top: 40, left: 0, right: 0, zIndex: 1100, maxHeight: 320, overflowY: "auto" }}>
              {results.map((r) => (
                <button key={r.site_id} className="btn ghost" style={{ width: "100%", justifyContent: "flex-start", textAlign: "left", borderRadius: 0 }}
                  onClick={() => { handle.current?.flyTo(r.lat, r.lon); setParams(filters, r.site_id); setResults([]); setQ(r.address); }}>
                  <span><b>{r.address}</b><br /><span className="small muted">{r.suburb}</span></span>
                </button>))}
            </div>)}
        </div>
        <Filters f={filters} set={(f) => setParams(f)} suburbs={suburbs} territories={territories} closers={closers} />
        <div className="small muted" style={{ marginTop: 14 }}>Filters are in the address bar: copy it to share this view.</div>
      </div>
      <div style={{ position: "relative", minWidth: 0 }}>
        <div className="card" style={{ position: "absolute", top: 12, left: 60, right: focused ? 432 : 60, zIndex: 900, padding: "8px 12px" }}>
          <div className="spread" style={{ flexWrap: "wrap" }}>
            <div className="row small" style={{ gap: 12, flexWrap: "wrap" }}>
              {loading ? <b>Loading sites…</b> : <b>{visible.length.toLocaleString()} sites</b>}
              <span className="row" style={{ gap: 4 }}><span style={{ width: 10, height: 10, borderRadius: 5, background: "#1F4D3A", display: "inline-block" }} /> Tier 1 {stats.t1.toLocaleString()}</span>
              <span className="row" style={{ gap: 4 }}><span style={{ width: 10, height: 10, borderRadius: 5, background: "#2D6CDF", display: "inline-block" }} /> Tier 2 {stats.t2.toLocaleString()}</span>
              {selected.size > 0 && <span className="row" style={{ gap: 4 }}><span style={{ width: 10, height: 10, borderRadius: 5, background: "#F2694B", display: "inline-block" }} /> Selected {selected.size.toLocaleString()}</span>}
            </div>
            <div className="row">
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
        {loadErr && <div className="card pad err" style={{ position: "absolute", top: 120, left: 60, zIndex: 900 }}>Couldn&apos;t load sites: {loadErr}</div>}
        <LeafletMap points={points} visible={visible} selected={selected} focused={focused} territories={territories}
          lasso={lasso} onLasso={onLasso} onHover={onHover} onClick={(p) => setParams(filters, p.id)} handleRef={handle} />
        {hover && <HoverCard p={hover.p} x={hover.x} y={hover.y} address={addr[hover.p.id]} settings={settings} />}
        {focused && (
          <div style={{ position: "absolute", top: 0, right: 0, bottom: 0, width: 420, zIndex: 950 }}>
            <SitePanel siteId={focused} settings={settings} closers={closers} territories={territories} meId={meId}
              onClose={() => setParams(filters, null)} onChanged={(patch) => onSiteChanged(focused, patch)} />
          </div>)}
      </div>
    </div>
  );
}
