"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { parsePoints, type MapPoint } from "@/lib/points";
import { pointInRing, splitTerritories, TERRITORY_COLOURS } from "@/lib/territory";
import { ACTIVITY_LABEL, AREAS, type ActivityType, type Campaign, type GeoJSONPolygon, type Profile, type Territory } from "@/lib/types";
import type { TrailStop } from "./TerritoryMap";
import { statusColour } from "@/components/map/colours";
import KnockBadge from "@/components/map/KnockBadge";
import { distanceText, flagReason, knockFlag, knockSettings, KNOCK_DEFAULTS, type KnockSettings } from "@/lib/knock";

const TerritoryMap = dynamic(() => import("./TerritoryMap"), { ssr: false });

interface Progress { territory_id: string; sites: number; flyered: number; knocked: number; leads: number; visits: number; signed: number }
type Preview = Territory & { preview: true; site_ids: string[] };

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "—");

export default function TerritoriesApp({ initialTerritories, closers, campaigns: initialCampaigns, trailCloser: trailInit }: { initialTerritories: Territory[]; closers: Profile[]; campaigns: Campaign[]; trailCloser?: string }) {
  const sb = supabaseBrowser();
  const [tab, setTab] = useState<"territories" | "trails">(trailInit ? "trails" : "territories");
  const [territories, setTerritories] = useState(initialTerritories);
  const [campaigns, setCampaigns] = useState(initialCampaigns);
  const [campaign, setCampaign] = useState<string>(initialCampaigns[0]?.id ?? "");
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [points, setPoints] = useState<MapPoint[] | null>(null);
  const [area, setArea] = useState<string>("Henderson");
  const [tier, setTier] = useState("tier1");
  const [n, setN] = useState(6);
  const [onlyFree, setOnlyFree] = useState(true);
  const [preview, setPreview] = useState<Preview[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [editPoly, setEditPoly] = useState<GeoJSONPolygon | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [msg, setMsg] = useState("");
  const [trailCloser, setTrailCloser] = useState(trailInit ?? closers.find((c) => c.role === "closer")?.id ?? "");
  const [trailDay, setTrailDay] = useState(new Date().toLocaleDateString("en-CA"));
  const [trail, setTrail] = useState<(TrailStop & { address: string; m: number | null; acc: number | null; refTo: string | null })[]>([]);
  const [knock, setKnock] = useState<KnockSettings>(KNOCK_DEFAULTS);
  const [splitOpen, setSplitOpen] = useState(false);
  const [assigning, setAssigning] = useState<string | null>(null);

  const shown = useMemo(() => territories.filter((t) => !campaign || t.campaign_id === campaign), [territories, campaign]);
  const names = Object.fromEntries(closers.map((c) => [c.id, c.name || c.email]));

  const refresh = useCallback(async () => {
    const [{ data: ts }, { data: pr }] = await Promise.all([
      sb.from("territories").select("*").order("name"),
      sb.rpc("territory_progress", { p_campaign: campaign || null }),
    ]);
    setTerritories((ts as Territory[]) ?? []);
    setProgress(Object.fromEntries(((pr as Progress[]) ?? []).map((p) => [p.territory_id, p])));
  }, [sb, campaign]);
  useEffect(() => { refresh(); }, [refresh]);

  async function loadPoints() {
    if (points) return points;
    setMsg("Loading sites…");
    const { data, error } = await sb.rpc("map_points");
    if (error) { setMsg(error.message); return null; }
    const p = parsePoints(data as unknown[][]);
    setPoints(p); setMsg("");
    return p;
  }

  async function newCampaign() {
    const name = prompt("Campaign name", `${area} ${new Date().toLocaleDateString("en-NZ", { month: "short", year: "numeric" })}`);
    if (!name) return;
    const { data, error } = await sb.from("campaigns").insert({ name, area, tier, start_date: new Date().toISOString().slice(0, 10) }).select().single();
    if (error) return setMsg(error.message);
    setCampaigns((c) => [data as Campaign, ...c]); setCampaign((data as Campaign).id);
  }

  async function doPreview() {
    const pts = await loadPoints(); if (!pts) return;
    const pool = pts.filter((p) => p.area === area && (tier === "all" || `tier${p.tier}` === tier) && (!onlyFree || !p.territory) && !p.dnk);
    if (!pool.length) return setMsg("No matching sites to split.");
    const split = splitTerritories(pool.map((p) => ({ id: p.id, lat: p.lat, lng: p.lng })), n, area);
    setPreview(split.map((s, i) => ({ id: `preview-${i}`, name: s.name, polygon: s.polygon, closer_id: null, campaign_id: campaign || null, colour: s.colour, preview: true, site_ids: s.site_ids })));
    setMsg(`Preview: ${pool.length.toLocaleString()} sites into ${split.length} territories of ~${Math.round(pool.length / split.length)} each.`);
  }

  async function savePreview() {
    if (!campaign) return setMsg("Pick or create a campaign first.");
    setMsg("Saving…");
    for (const p of preview) {
      const { data, error } = await sb.from("territories").insert({ name: p.name, polygon: p.polygon, colour: p.colour, campaign_id: campaign }).select("id").single();
      if (error) return setMsg(error.message);
      const r = await sb.rpc("bulk_update_sites", { ids: p.site_ids, patch: { territory_id: data!.id } });
      if (r.error) return setMsg(r.error.message);
    }
    setPreview([]); setPoints(null); setMsg("Saved."); refresh();
  }

  async function update(id: string, patch: Partial<Territory>) {
    const { error } = await sb.from("territories").update(patch).eq("id", id);
    if (error) return setMsg(error.message);
    setTerritories((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }

  /** Sites inside the polygon (matching the campaign's tier) join the territory; its sites outside leave it. */
  async function reassignByPolygon(id: string, poly: GeoJSONPolygon) {
    const pts = await loadPoints(); if (!pts) return;
    const camp = campaigns.find((c) => c.id === (territories.find((t) => t.id === id)?.campaign_id ?? campaign));
    const ring = poly.coordinates[0];
    const inside = pts.filter((p) => (!camp || camp.tier === "all" || `tier${p.tier}` === camp.tier) && pointInRing(p.lng, p.lat, ring)).map((p) => p.id);
    const leaving = pts.filter((p) => p.territory === id && !inside.includes(p.id)).map((p) => p.id);
    if (inside.length) await sb.rpc("bulk_update_sites", { ids: inside, patch: { territory_id: id } });
    if (leaving.length) await sb.rpc("bulk_update_sites", { ids: leaving, patch: { territory_id: null } });
    setPoints(null);
    setMsg(`${inside.length.toLocaleString()} sites now in this territory${leaving.length ? `, ${leaving.length} moved out` : ""}.`);
    refresh();
  }

  async function onPolygon(id: string | null, poly: GeoJSONPolygon) {
    if (id) { setEditPoly(poly); return; }
    setDrawing(false);
    if (!campaign) return setMsg("Pick or create a campaign first.");
    const name = prompt("Territory name", `${area} ${shown.length + 1}`);
    if (!name) return;
    const { data, error } = await sb.from("territories").insert({ name, polygon: poly, campaign_id: campaign, colour: TERRITORY_COLOURS[shown.length % TERRITORY_COLOURS.length] }).select("id").single();
    if (error) return setMsg(error.message);
    await reassignByPolygon(data!.id, poly);
  }

  async function saveShape() {
    if (!editing || !editPoly) return setEditing(null);
    await update(editing, { polygon: editPoly });
    await reassignByPolygon(editing, editPoly);
    setEditing(null); setEditPoly(null);
  }

  async function remove(t: Territory) {
    if (!confirm(`Delete ${t.name}? Its sites keep their history but lose the territory.`)) return;
    const { error } = await sb.from("territories").delete().eq("id", t.id);
    if (error) return setMsg(error.message);
    refresh();
  }

  async function loadTrail() {
    const start = new Date(trailDay + "T00:00:00"), end = new Date(start.getTime() + 86400000);
    const ks = await sb.from("settings").select("knock_amber_m,knock_red_m,knock_max_accuracy_m").eq("id", 1).maybeSingle();
    const k = knockSettings(ks.data);
    setKnock(k);
    const { data, error } = await sb.from("activities").select("type, note, lat, lng, gps_accuracy, distance_m, distance_ref, created_at, recorded_at, sites(address)")
      .eq("closer_id", trailCloser).gte("created_at", start.toISOString()).lt("created_at", new Date(end.getTime() + 86400000).toISOString())
      .order("created_at");
    if (error) return setMsg(error.message);
    type Row = { type: ActivityType; note: string | null; lat: number | null; lng: number | null; gps_accuracy: number | null; distance_m: number | null; distance_ref: string | null;
      created_at: string; recorded_at: string | null; sites: { address: string } | null };
    const rows = ((data as unknown as Row[]) ?? [])
      .map((r) => ({ ...r, at: new Date(r.recorded_at ?? r.created_at) }))
      .filter((r) => r.at >= start && r.at < end)
      .sort((a, b) => +a.at - +b.at);
    setTrail(rows.filter((r) => r.lat != null).map((r) => ({
      lat: r.lat!, lng: r.lng!, time: r.at.toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" }),
      label: `${ACTIVITY_LABEL[r.type]} · ${r.sites?.address ?? ""}`, note: r.note, colour: statusColour(r.type), address: r.sites?.address ?? "",
      m: r.distance_m, acc: r.gps_accuracy, refTo: r.distance_ref,
      ...(r.type === "admin_note" ? {} : { flag: knockFlag(r.distance_m, r.gps_accuracy, k), check: `${distanceText(r.distance_m, r.gps_accuracy, r.distance_ref, k).text} · ${flagReason(r.distance_m, r.gps_accuracy, r.distance_ref, k)}` }),
    })));
    const flagged = rows.filter((r) => r.type !== "admin_note" && ["amber", "red"].includes(knockFlag(r.distance_m, r.gps_accuracy, k))).length;
    setMsg(rows.length ? `${rows.length} stops${rows.some((r) => r.lat == null) ? ` (${rows.filter((r) => r.lat == null).length} without GPS)` : ""}${flagged ? ` · ${flagged} flagged far from the house` : ""}.` : "No activity that day.");
  }

  async function routeSheets() {
    setMsg("Starting route sheets…");
    const r = await fetch("/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "route_sheets", source: "all_closers", day: new Date().toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" }) }) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? "Route sheets for today are building: download them from Offers and mailers." : j.error ?? "Couldn't start the route sheets.");
  }

  const mapTerritories = [...shown, ...preview].map((t) => (t.id === editing && editPoly ? { ...t, polygon: editPoly } : t));
  const camp = campaigns.find((c) => c.id === campaign);
  const tierWord = camp ? (camp.tier === "tier1" ? "Tier 1 " : camp.tier === "tier2" ? "Tier 2 " : "") : "";
  const totalSites = shown.reduce((a, t) => a + (progress[t.id]?.sites ?? 0), 0);
  const headline = shown.length ? `${shown.length} ${shown.length === 1 ? "territory" : "territories"}, about ${Math.round(totalSites / shown.length).toLocaleString()} ${tierWord}sites each` : "No territories yet";
  const isToday = trailDay === new Date().toLocaleDateString("en-CA");
  const labels = useMemo(() => Object.fromEntries(shown.map((t) => [t.id, t.closer_id ? names[t.closer_id] ?? "" : `Unassigned${progress[t.id] ? ` · ${progress[t.id].sites.toLocaleString()} sites` : ""}`])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, progress, closers]);
  const closerSelect = (t: Territory) => (
    <select id={`closer-${t.id}`} value={t.closer_id ?? ""} onChange={(e) => { update(t.id, { closer_id: e.target.value || null }); setAssigning(null); }} style={{ flex: 1 }}>
      <option value="">— Unassigned —</option>{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}
    </select>);
  return (
    <div className="terr-layout">
      <div className="terr-map">
        <TerritoryMap territories={tab === "trails" ? shown : mapTerritories} editingId={editing} drawing={drawing} onPolygon={onPolygon}
          trail={tab === "trails" ? trail : []} labels={labels}
          points={tab === "territories" && preview.length && points ? points.filter((p) => preview.some((pv) => pv.site_ids.includes(p.id))).map((p) => ({ lat: p.lat, lng: p.lng, colour: preview.find((pv) => pv.site_ids.includes(p.id))!.colour })) : []} />
        <div style={{ position: "absolute", left: 20, top: 20, display: "flex", flexWrap: "wrap", gap: 8, zIndex: 900, right: 70 }}>
          <button className={`pill ${splitOpen && tab === "territories" ? "on" : ""}`} style={{ fontWeight: 700 }} onClick={() => { setTab("territories"); setTrail([]); setSplitOpen(!splitOpen || tab !== "territories"); }}>
            Auto-split {tier === "tier1" ? "Tier 1" : tier === "tier2" ? "Tier 2" : "sites"}</button>
          <button className={`pill ${drawing ? "coral" : ""}`} onClick={() => { setTab("territories"); setDrawing(!drawing); }}>{drawing ? "Click corners, double-click to finish" : "Draw territory"}</button>
          <button className={`pill ${tab === "trails" ? "on" : ""}`} onClick={() => { if (tab === "trails") { setTab("territories"); setTrail([]); } else setTab("trails"); }}>
            Show closer trails: {isToday ? "today" : new Date(trailDay + "T00:00:00").toLocaleDateString("en-NZ", { day: "numeric", month: "short" })}</button>
        </div>
      </div>

      <aside className="panel terr-side">
        <div>
          <div className="eyebrow" style={{ fontSize: 12 }}>Territories · {camp ? camp.name : "all campaigns"}</div>
          <h1 style={{ margin: "4px 0 0", fontSize: 26 }}>{tab === "trails" ? "Closer trails" : headline}</h1>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <select aria-label="Campaign" value={campaign} onChange={(e) => setCampaign(e.target.value)} style={{ flex: 1 }}>
            <option value="">All campaigns</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button className="btn" onClick={newCampaign}>+ Campaign</button>
        </div>
        {msg && <div className="small" style={{ background: "var(--green-soft)", borderRadius: 10, padding: "10px 12px" }}>{msg}{/Offers and mailers/.test(msg) && <> <a href="/downloads">Open</a></>}</div>}

        {tab === "territories" && <>
          {(splitOpen || preview.length > 0) && (
            <div style={{ border: "1px solid var(--line)", borderRadius: 12, padding: "12px 14px", display: "grid", gap: 10 }}>
              <div className="spread"><b>Auto-split</b><button className="btn ghost sm" style={{ minHeight: 0 }} onClick={() => setSplitOpen(false)} aria-label="Close">✕</button></div>
              <div className="row" style={{ alignItems: "end", gap: 8 }}>
                <label className="field" style={{ flex: 1 }}>Area<select value={area} onChange={(e) => setArea(e.target.value)}>{AREAS.map((a) => <option key={a}>{a}</option>)}</select></label>
                <label className="field" style={{ flex: 1 }}>Sites<select value={tier} onChange={(e) => setTier(e.target.value)}><option value="tier1">Tier 1</option><option value="tier2">Tier 2</option><option value="all">Both</option></select></label>
                <label className="field" style={{ width: 80 }}>Count<input type="number" min={1} max={60} value={n} onChange={(e) => setN(Number(e.target.value))} /></label>
              </div>
              <label className="row small" style={{ fontWeight: 600, gap: 6 }}><input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} /> Only sites without a territory</label>
              <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                <button className="btn primary sm" onClick={doPreview}>Preview split</button>
                {preview.length > 0 && <><button className="btn coral sm" onClick={savePreview}>Save {preview.length} territories</button><button className="btn sm" onClick={() => setPreview([])}>Discard</button></>}
              </div>
            </div>)}

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {shown.length === 0 && <div className="small muted">No territories yet. Use Auto-split or Draw territory on the map.</div>}
            {shown.map((t) => {
              const p = progress[t.id];
              const knockedPct = p?.sites ? Math.round((100 * p.knocked) / p.sites) : 0;
              const free = !t.closer_id;
              return (
                <div key={t.id} className={free ? "dashed-coral" : ""} style={{ border: free ? undefined : "1px solid var(--line)", borderRadius: 12, padding: "12px 14px" }}>
                  <div className="spread" style={{ fontSize: 14, alignItems: "baseline" }}>
                    <span style={{ fontWeight: 800, display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span className="dot" style={{ background: t.colour, borderRadius: 3 }} />{t.name}</span>
                    <span className="muted num" style={{ whiteSpace: "nowrap" }}>{p ? `${p.sites.toLocaleString()} sites` : "…"}</span>
                  </div>
                  {free ? <>
                    <div style={{ fontSize: 13, color: "var(--coral-dark)", fontWeight: 700, marginTop: 6 }}>Not assigned yet</div>
                    {assigning === t.id
                      ? <div className="row" style={{ marginTop: 10, gap: 8 }}><label htmlFor={`closer-${t.id}`} className="small muted">Closer</label>{closerSelect(t)}</div>
                      : <button className="btn coral block" style={{ marginTop: 10, borderRadius: 8 }} onClick={() => setAssigning(t.id)}>Assign a closer</button>}
                  </> : <>
                    <div className="row" style={{ marginTop: 8, gap: 8 }}><label htmlFor={`closer-${t.id}`} className="small muted">Closer</label>{closerSelect(t)}</div>
                    <div className="progress" style={{ marginTop: 10 }}><div style={{ width: `${knockedPct}%` }} /></div>
                  </>}
                  <div className="spread small" style={{ marginTop: 4, gap: 4, color: "var(--ink-2)" }}>
                    <span title={p ? `${pct(p.flyered, p.sites)} flyered · ${p.leads} leads · ${p.visits} visits` : undefined}>
                      {p ? (free ? `${pct(p.flyered, p.sites)} flyered · ${p.leads} leads` : `${knockedPct}% knocked · ${p.signed} signed · ${p.leads} leads`) : "…"}</span>
                    <span className="row" style={{ gap: 2, flex: "none" }}>
                      {editing === t.id
                        ? <><button className="btn coral sm" onClick={saveShape}>Save shape</button><button className="btn sm" onClick={() => { setEditing(null); setEditPoly(null); }}>Cancel</button></>
                        : <button className="btn ghost sm" style={{ minHeight: 24, padding: "0 6px", fontWeight: 600 }} onClick={() => { setEditing(t.id); setEditPoly(null); }}>Edit shape</button>}
                      <input type="color" aria-label="Colour" value={t.colour} onChange={(e) => update(t.id, { colour: e.target.value })} style={{ width: 22, height: 20, padding: 0, border: 0, background: "none" }} />
                      <button className="btn ghost sm" style={{ minHeight: 24, padding: "0 6px" }} onClick={() => remove(t)} title="Delete" aria-label={`Delete ${t.name}`}>✕</button>
                    </span>
                  </div>
                </div>);
            })}
          </div>
          {editing && <p className="small muted" style={{ margin: 0 }}>Drag the white handles to reshape, then Save shape: sites inside join this territory, its sites outside leave it.</p>}
        </>}

        {tab === "trails" && <>
          <div className="row" style={{ alignItems: "end", flexWrap: "wrap", gap: 8 }}>
            <label className="field" style={{ flex: 1 }}>Closer<select value={trailCloser} onChange={(e) => setTrailCloser(e.target.value)}>{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}</select></label>
            <label className="field">Date<input type="date" value={trailDay} onChange={(e) => setTrailDay(e.target.value)} /></label>
            <button className="btn primary" onClick={loadTrail}>Show trail</button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
            {trail.length === 0 && <div className="small muted">Pick a closer and a day.</div>}
            {trail.map((s, i) => (
              <div key={i} className="row" style={{ alignItems: "flex-start", gap: 10 }}>
                <span style={{ flex: "none", width: 24, height: 24, borderRadius: 99, background: s.colour, color: "#fff", fontWeight: 800, fontSize: 11, display: "flex", alignItems: "center", justifyContent: "center" }}>{i + 1}</span>
                <div style={{ minWidth: 0 }}><b>{s.time} · {s.label.split(" · ")[0]}</b><div className="muted">{s.address}</div>
                  {s.flag && <div style={{ marginTop: 3 }}><KnockBadge m={s.m} acc={s.acc} refTo={s.refTo} s={knock} explain /></div>}
                  {s.note && <div className="muted"><i>{s.note}</i></div>}</div>
              </div>))}
          </div>
          <p className="small muted" style={{ margin: 0 }}>{names[trailCloser]}: GPS points joined in time order. Saves made offline use the phone&apos;s time.</p>
        </>}

        <div style={{ marginTop: "auto", display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
          <button className="btn" style={{ minHeight: 44, fontSize: 13 }} onClick={routeSheets}>Download route sheets</button>
          <a className="btn" style={{ minHeight: 44, fontSize: 13 }} href="/downloads">Download mailers (PDF)</a>
          <a className="btn" style={{ minHeight: 44, fontSize: 13 }} href="/api/export/sites">Export sites (CSV)</a>
          <a className="btn" style={{ minHeight: 44, fontSize: 13 }} href="/api/export/activities">Export activity (CSV)</a>
        </div>
      </aside>
    </div>
  );
}
