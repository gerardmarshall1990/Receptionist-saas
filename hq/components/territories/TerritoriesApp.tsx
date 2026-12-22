"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { parsePoints, type MapPoint } from "@/lib/points";
import { pointInRing, splitTerritories, TERRITORY_COLOURS } from "@/lib/territory";
import { ACTIVITY_LABEL, AREAS, type ActivityType, type Campaign, type GeoJSONPolygon, type Profile, type Territory } from "@/lib/types";
import type { TrailStop } from "./TerritoryMap";

const TerritoryMap = dynamic(() => import("./TerritoryMap"), { ssr: false });

interface Progress { territory_id: string; sites: number; flyered: number; knocked: number; leads: number; visits: number; signed: number }
type Preview = Territory & { preview: true; site_ids: string[] };

const OUTCOME_COLOUR: Partial<Record<ActivityType, string>> = {
  flyer_delivered: "#7D8A83", knocked: "#2D6CDF", no_answer: "#A0A8A3", not_interested: "#4A5568", renting_landlord_pack: "#8A5CD1",
  no_hawkers: "#14231C", lead: "#F2694B", visit_booked: "#B8432A", signed: "#1F4D3A", admin_note: "#D69E2E",
};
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
  const [trail, setTrail] = useState<(TrailStop & { address: string })[]>([]);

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
    const { data, error } = await sb.from("activities").select("type, note, lat, lng, created_at, recorded_at, sites(address)")
      .eq("closer_id", trailCloser).gte("created_at", start.toISOString()).lt("created_at", new Date(end.getTime() + 86400000).toISOString())
      .order("created_at");
    if (error) return setMsg(error.message);
    type Row = { type: ActivityType; note: string | null; lat: number | null; lng: number | null; created_at: string; recorded_at: string | null; sites: { address: string } | null };
    const rows = ((data as unknown as Row[]) ?? [])
      .map((r) => ({ ...r, at: new Date(r.recorded_at ?? r.created_at) }))
      .filter((r) => r.at >= start && r.at < end)
      .sort((a, b) => +a.at - +b.at);
    setTrail(rows.filter((r) => r.lat != null).map((r) => ({
      lat: r.lat!, lng: r.lng!, time: r.at.toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" }),
      label: `${ACTIVITY_LABEL[r.type]} · ${r.sites?.address ?? ""}`, note: r.note, colour: OUTCOME_COLOUR[r.type] ?? "#14231C", address: r.sites?.address ?? "",
    })));
    setMsg(rows.length ? `${rows.length} stops${rows.some((r) => r.lat == null) ? ` (${rows.filter((r) => r.lat == null).length} without GPS)` : ""}.` : "No activity that day.");
  }

  const mapTerritories = [...shown, ...preview].map((t) => (t.id === editing && editPoly ? { ...t, polygon: editPoly } : t));
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(420px, 46%) 1fr", height: "100vh" }}>
      <div style={{ overflowY: "auto", padding: "20px 22px", background: "var(--ivory)" }}>
        <div className="pagehead">
          <h1>Territories</h1>
          <div className="row">
            <button className={`btn sm ${tab === "territories" ? "primary" : ""}`} onClick={() => { setTab("territories"); setTrail([]); }}>Territories</button>
            <button className={`btn sm ${tab === "trails" ? "primary" : ""}`} onClick={() => setTab("trails")}>Closer trails</button>
          </div>
        </div>
        {msg && <div className="card pad small" style={{ marginBottom: 12 }}>{msg}</div>}

        {tab === "territories" && <>
          <div className="card pad" style={{ marginBottom: 14 }}>
            <div className="row" style={{ marginBottom: 10 }}>
              <label className="field" style={{ flex: 1 }}>Campaign
                <select value={campaign} onChange={(e) => setCampaign(e.target.value)}>
                  <option value="">All campaigns</option>
                  {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <button className="btn sm" style={{ alignSelf: "end" }} onClick={newCampaign}>+ Campaign</button>
            </div>
            <h3 style={{ marginBottom: 8 }}>Auto-split</h3>
            <div className="row" style={{ flexWrap: "wrap", alignItems: "end" }}>
              <label className="field">Area<select value={area} onChange={(e) => setArea(e.target.value)}>{AREAS.map((a) => <option key={a}>{a}</option>)}</select></label>
              <label className="field">Sites<select value={tier} onChange={(e) => setTier(e.target.value)}><option value="tier1">Tier 1</option><option value="tier2">Tier 2</option><option value="all">Both</option></select></label>
              <label className="field" style={{ width: 90 }}>Territories<input type="number" min={1} max={60} value={n} onChange={(e) => setN(Number(e.target.value))} /></label>
              <label className="row small" style={{ fontWeight: 600 }}><input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} /> Only sites without a territory</label>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary sm" onClick={doPreview}>Preview split</button>
              {preview.length > 0 && <><button className="btn coral sm" onClick={savePreview}>Save {preview.length} territories</button><button className="btn sm" onClick={() => setPreview([])}>Discard</button></>}
              <button className={`btn sm ${drawing ? "coral" : ""}`} onClick={() => setDrawing(!drawing)}>{drawing ? "Click corners, double-click to finish" : "Draw a territory"}</button>
            </div>
          </div>

          <div className="card">
            <table className="data">
              <thead><tr><th>Territory</th><th>Closer</th><th>Sites</th><th>Flyered</th><th>Knocked</th><th>Leads</th><th>Visits</th><th>Signed</th><th></th></tr></thead>
              <tbody>
                {shown.length === 0 && <tr><td colSpan={9} className="empty">No territories yet. Use Auto-split or Draw.</td></tr>}
                {shown.map((t) => {
                  const p = progress[t.id];
                  return (
                    <tr key={t.id}>
                      <td><span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: t.colour, marginRight: 6 }} /><b>{t.name}</b></td>
                      <td><select value={t.closer_id ?? ""} onChange={(e) => update(t.id, { closer_id: e.target.value || null })}>
                        <option value="">— Unassigned —</option>{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}</select></td>
                      <td className="num">{p?.sites ?? "…"}</td>
                      <td className="num">{p ? pct(p.flyered, p.sites) : ""}</td>
                      <td className="num">{p ? pct(p.knocked, p.sites) : ""}</td>
                      <td className="num">{p?.leads ?? ""}</td><td className="num">{p?.visits ?? ""}</td><td className="num">{p?.signed ?? ""}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {editing === t.id
                          ? <><button className="btn coral sm" onClick={saveShape}>Save shape</button> <button className="btn sm" onClick={() => { setEditing(null); setEditPoly(null); }}>Cancel</button></>
                          : <button className="btn sm" onClick={() => { setEditing(t.id); setEditPoly(null); }}>Edit shape</button>}{" "}
                        <input type="color" value={t.colour} onChange={(e) => update(t.id, { colour: e.target.value })} style={{ width: 28, height: 26, padding: 0, border: 0, verticalAlign: "middle" }} />{" "}
                        <button className="btn ghost sm" onClick={() => remove(t)} title="Delete">✕</button>
                      </td>
                    </tr>);
                })}
              </tbody>
            </table>
          </div>
          {editing && <p className="small muted">Drag the white handles to reshape, then Save shape: sites inside join this territory, its sites outside leave it.</p>}
        </>}

        {tab === "trails" && <>
          <div className="card pad row" style={{ alignItems: "end", marginBottom: 14, flexWrap: "wrap" }}>
            <label className="field" style={{ flex: 1 }}>Closer<select value={trailCloser} onChange={(e) => setTrailCloser(e.target.value)}>{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}</select></label>
            <label className="field">Date<input type="date" value={trailDay} onChange={(e) => setTrailDay(e.target.value)} /></label>
            <button className="btn primary" onClick={loadTrail}>Show trail</button>
          </div>
          <div className="card">
            <table className="data">
              <thead><tr><th>#</th><th>Time</th><th>Outcome</th><th>Address</th><th>Note</th></tr></thead>
              <tbody>
                {trail.length === 0 && <tr><td colSpan={5} className="empty">Pick a closer and a day.</td></tr>}
                {trail.map((s, i) => (
                  <tr key={i}><td>{i + 1}</td><td className="num">{s.time}</td>
                    <td><span className="chip" style={{ background: s.colour, color: "#fff" }}>{s.label.split(" · ")[0]}</span></td>
                    <td>{s.address}</td><td>{s.note}</td></tr>))}
              </tbody>
            </table>
          </div>
          <p className="small muted">{names[trailCloser]}: GPS points joined in time order. Saves made offline use the phone&apos;s time.</p>
        </>}
      </div>
      <div style={{ position: "relative" }}>
        <TerritoryMap territories={tab === "trails" ? shown : mapTerritories} editingId={editing} drawing={drawing} onPolygon={onPolygon}
          trail={tab === "trails" ? trail : []}
          points={tab === "territories" && preview.length && points ? points.filter((p) => preview.some((pv) => pv.site_ids.includes(p.id))).map((p) => ({ lat: p.lat, lng: p.lng, colour: preview.find((pv) => pv.site_ids.includes(p.id))!.colour })) : []} />
      </div>
    </div>
  );
}
