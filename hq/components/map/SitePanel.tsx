"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { nzd, signedNzd, siteNumbers } from "@/lib/finance";
import { planSvg, type SitePlan } from "@/lib/plan";
import { ACTIVITY_LABEL, STATUS_LABEL, type ActivityType, type Profile, type Settings, type SiteRow, type Territory } from "@/lib/types";

interface Activity { id: number; type: ActivityType; note: string | null; created_at: string; recorded_at: string | null; closer_id: string | null; lat: number | null; lng: number | null; gps_accuracy: number | null }

export default function SitePanel({ siteId, settings, closers, territories, meId, onClose, onChanged }: {
  siteId: string; settings: Settings; closers: Profile[]; territories: Territory[]; meId: string;
  onClose(): void; onChanged(patch: Partial<SiteRow>): void;
}) {
  const sb = supabaseBrowser();
  const [site, setSite] = useState<SiteRow | null>(null);
  const [plan, setPlan] = useState<SitePlan | null>(null);
  const [acts, setActs] = useState<Activity[]>([]);
  const [leads, setLeads] = useState<{ id: string; name: string; phone: string; source: string; status: string; created_at: string }[]>([]);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const names = Object.fromEntries(closers.map((c) => [c.id, c.name || c.email]));

  const load = useCallback(async () => {
    const [s, p, a, l] = await Promise.all([
      sb.from("sites").select("*").eq("site_id", siteId).single(),
      sb.from("site_plans").select("plan").eq("site_id", siteId).maybeSingle(),
      sb.from("activities").select("*").eq("site_id", siteId).order("created_at", { ascending: false }),
      sb.from("leads").select("id,name,phone,source,status,created_at").eq("site_id", siteId).order("created_at", { ascending: false }),
    ]);
    setSite(s.data as SiteRow); setPlan((p.data?.plan as SitePlan) ?? null);
    setActs((a.data as Activity[]) ?? []); setLeads(l.data ?? []);
  }, [sb, siteId]);
  useEffect(() => { setSite(null); load(); }, [load]);

  async function update(patch: Partial<SiteRow>) {
    setErr("");
    const { error } = await sb.from("sites").update(patch).eq("site_id", siteId);
    if (error) return setErr(error.message);
    setSite((s) => (s ? { ...s, ...patch } : s)); onChanged(patch);
  }
  async function addNote() {
    if (!note.trim()) return;
    const { error } = await sb.from("activities").insert({ site_id: siteId, closer_id: meId, type: "admin_note", note: note.trim() });
    if (error) return setErr(error.message);
    setNote(""); load();
  }

  if (!site) return <aside className="panel"><div className="empty">Loading…</div></aside>;
  const n = siteNumbers(site, settings);
  return (
    <aside className="panel">
      <div className="spread" style={{ alignItems: "flex-start" }}>
        <div>
          <h2 style={{ lineHeight: 1.2 }}>{site.address}</h2>
          <div className="row small muted" style={{ marginTop: 4, flexWrap: "wrap", gap: 6 }}>
            <span>{site.suburb}</span><span>·</span><span>{Math.round(site.site_m2).toLocaleString()} m²</span>
            <span className={`chip ${site.tier === "tier1" ? "t1" : "t2"}`}>{site.tier === "tier1" ? "Tier 1" : "Tier 2"}</span>
            {(site.crane_needed_3bed || site.crane_needed_2bed) && <span className="chip coral">Crane</span>}
            {site.do_not_knock && <span className="chip dark">Do not knock</span>}
          </div>
        </div>
        <button className="btn ghost sm" onClick={onClose} aria-label="Close">✕</button>
      </div>

      <div style={{ margin: "12px 0", borderRadius: 12, overflow: "hidden", border: "1px solid var(--line)" }}
        dangerouslySetInnerHTML={{ __html: planSvg(plan, { width: 380, height: 260, product: n.best ?? "both" }).replace(/width="380" height="260"/, 'width="100%"') }} />

      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        <span className="chip">{STATUS_LABEL[site.status] ?? site.status}</span>
        {site.last_activity_at && <span className="small muted">last activity {new Date(site.last_activity_at).toLocaleString("en-NZ")}</span>}
      </div>

      <table className="data" style={{ marginBottom: 8 }}>
        <thead><tr><th></th><th>All-in</th><th>Rent/wk</th><th>Repay/wk</th><th>Surplus/wk</th></tr></thead>
        <tbody>{(["3bed", "2bed"] as const).map((k) => {
          const v = n[k];
          return (
            <tr key={k} className={n.best === k ? "best" : ""} style={{ opacity: v.fits ? 1 : 0.45 }}>
              <td style={{ fontWeight: 700 }}>{k === "3bed" ? "3-bed" : "2-bed"} {n.best === k && <span className="tag-best">Best</span>}{!v.fits && <span className="small"> doesn&apos;t fit</span>}</td>
              <td className="num" title={`unit ${nzd(v.costs.unit)} + site ${nzd(v.costs.site)}${v.crane ? ` + crane ${nzd(v.costs.crane)}` : ""} + council ${nzd(v.costs.dc)} + Watercare ${v.costs.igc == null ? "not yet counted" : nzd(v.costs.igc)}`}>{nzd(v.allIn)}{v.crane && <div className="small muted">incl. crane</div>}</td>
              <td className="num">{nzd(v.rent)}</td><td className="num">{nzd(v.repayment)}</td>
              <td className="num" style={{ fontWeight: 800 }}>{signedNzd(v.surplus)}</td>
            </tr>);
        })}</tbody>
      </table>
      <p className="small muted" style={{ marginTop: 0 }}>
        Rent: {site.rent_3bed_source ?? "—"}<br />
        All-in = supplier price + site costs{settings.crane_cost ? " (+ crane where needed)" : ""} + council contribution ({site.ipa ? "Investment Priority Area" : "normal area"}{site.ipa_area ? `: ${site.ipa_area}` : ""}, {nzd(n["3bed"].costs.dc)}){n["3bed"].costs.igc == null ? "; Watercare connection charge not yet counted" : ` + Watercare ${nzd(n["3bed"].costs.igc)}`}. Hover a cost for the breakdown.
      </p>

      <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 10 }}>
        <label className="field">Assigned closer
          <select value={site.assigned_closer ?? ""} onChange={(e) => update({ assigned_closer: e.target.value || null })}>
            <option value="">— Territory closer —</option>
            {closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}
          </select>
        </label>
        <label className="field">Territory
          <select value={site.territory_id ?? ""} onChange={(e) => update({ territory_id: e.target.value || null })}>
            <option value="">— None —</option>
            {territories.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      </div>
      <div className="row" style={{ marginBottom: 12, flexWrap: "wrap" }}>
        <label className="row small" style={{ fontWeight: 600 }}>
          <input type="checkbox" checked={site.do_not_knock} onChange={(e) => update({ do_not_knock: e.target.checked })} /> Do not knock
        </label>
        <a className="btn coral sm" href={`/api/offer/${site.site_id}`} target="_blank" rel="noreferrer">Generate offer (PDF)</a>
        <a className="btn sm" href={`/o/${site.site_id}`} target="_blank" rel="noreferrer">QR page</a>
        {site.satellite && <a className="btn sm" href={site.satellite} target="_blank" rel="noreferrer">Satellite</a>}
      </div>
      {err && <p className="err">{err}</p>}

      {leads.length > 0 && <>
        <h3 style={{ margin: "8px 0" }}>Leads</h3>
        {leads.map((l) => <div key={l.id} className="small" style={{ padding: "4px 0" }}><b>{l.name}</b> {l.phone} · {l.source} · {l.status} · {new Date(l.created_at).toLocaleDateString("en-NZ")}</div>)}
      </>}

      <h3 style={{ margin: "12px 0 8px" }}>Activity</h3>
      <div className="row" style={{ marginBottom: 10 }}>
        <input placeholder="Add an admin note…" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addNote()} />
        <button className="btn primary sm" onClick={addNote}>Add</button>
      </div>
      {acts.length === 0 && <p className="small muted">No activity yet.</p>}
      <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {acts.map((a) => (
          <li key={a.id} style={{ padding: "8px 0", borderTop: "1px solid var(--ivory-2)" }}>
            <div className="spread small"><b>{ACTIVITY_LABEL[a.type]}</b><span className="muted">{new Date(a.recorded_at ?? a.created_at).toLocaleString("en-NZ")}</span></div>
            <div className="small muted">{a.closer_id ? names[a.closer_id] ?? "Closer" : "QR page"}
              {a.lat != null && <> · <a href={`https://www.google.com/maps?q=${a.lat},${a.lng}`} target="_blank" rel="noreferrer">GPS {a.lat.toFixed(5)}, {a.lng!.toFixed(5)}</a>{a.gps_accuracy != null && ` ±${Math.round(a.gps_accuracy)} m`}</>}
            </div>
            {a.note && <div style={{ marginTop: 2 }}>{a.note}</div>}
          </li>
        ))}
      </ol>
    </aside>
  );
}
