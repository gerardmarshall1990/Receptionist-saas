"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { nzd, siteNumbers } from "@/lib/finance";
import { dealScore } from "@/lib/score";
import { ProductCards } from "./HoverCard";
import { planSvg, type SitePlan } from "@/lib/plan";
import SiteExtras from "./SiteExtras";
import KnockBadge from "./KnockBadge";
import { knockSettings } from "@/lib/knock";
import SendOffer from "@/components/offer/SendOffer";
import { whyTier2Text } from "@/lib/listColumns";
import { shortRentSource } from "@/lib/templates/common";
import { ACTIVITY_LABEL, STATUS_LABEL, type ActivityType, type Profile, type Settings, type SiteRow, type Territory } from "@/lib/types";

interface Activity { id: number; type: ActivityType; note: string | null; created_at: string; recorded_at: string | null; closer_id: string | null; lat: number | null; lng: number | null; gps_accuracy: number | null; distance_m?: number | null; distance_ref?: string | null }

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
  const [assigning, setAssigning] = useState(false);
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

  /** show the rent-source tooltip above the text when there's no room for it below (panel bottom / screen bottom) */
  const flipTip = (e: React.SyntheticEvent<HTMLElement>) => {
    const el = e.currentTarget, box = el.querySelector<HTMLElement>(".tip-box");
    const panel = el.closest(".panel")?.getBoundingClientRect();
    const bottom = Math.min(window.innerHeight, panel?.bottom ?? window.innerHeight);
    el.classList.toggle("up", el.getBoundingClientRect().bottom + (box?.offsetHeight || 90) + 12 > bottom);
  };

  if (!site) return <aside className="panel"><div className="eyebrow">Selected site</div><div className="empty">Loading…</div></aside>;
  const n = siteNumbers(site, settings);
  const ds = dealScore(site, settings, n);
  const scoreTip = `Deal score ${ds.score}/100 for the ${ds.best ? (ds.best === "3bed" ? "3-bed" : "2-bed") : "best option"}: ` +
    `net after running costs ${Math.round(ds.parts.net * 100)}% (weight ${settings.score_w_net}), no crane ${Math.round(ds.parts.crane * 100)}% (${settings.score_w_crane}), ` +
    `outside a priority area ${Math.round(ds.parts.ipa * 100)}% (${settings.score_w_ipa}), site size ${Math.round(ds.parts.size * 100)}% (${settings.score_w_size}), ` +
    `rent confidence ${Math.round(ds.parts.rent * 100)}% (${settings.score_w_rent}). Weights are in Settings.`;
  const terr = territories.find((t) => t.id === site.territory_id);
  // the rent behind the best option's figures (else whichever source there is), shortened; the full string is the tooltip
  const rentSrc = n.best === "2bed"
    ? shortRentSource(site.rent_2bed_source ?? site.rent_3bed_source, site.sa2)
    : shortRentSource(site.rent_3bed_source ?? site.rent_2bed_source, site.sa2);
  const closerId = site.assigned_closer ?? terr?.closer_id ?? null;
  const fmt = (iso: string) => new Date(iso).toLocaleString("en-NZ", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const breakdown = (k: "3bed" | "2bed") => {
    const v = n[k];
    return `unit ${nzd(v.costs.unit)} + site ${nzd(v.costs.site)}${v.crane ? ` + crane ${nzd(v.costs.crane)}` : ""} + PIM ${nzd(v.costs.pim)} + council ${nzd(v.costs.dc)} + Watercare ${nzd(v.costs.igc)}${v.costs.singleService ? " (single service)" : ""}`;
  };
  return (
    <aside className="panel">
      <div>
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <div className="eyebrow" style={{ fontSize: 12 }}>Selected site</div>
          <button className="btn ghost sm" style={{ minHeight: 0, padding: "0 4px", marginTop: -4 }} onClick={onClose} aria-label="Close">✕</button>
        </div>
        <h1 style={{ margin: "4px 0 0" }}>{site.address.replace(/,? Auckland \d{4}$/, "")}</h1>
        <div style={{ fontSize: 13, color: "var(--ink-2)", marginTop: 4 }}>
          {site.area}{terr ? ` · Territory ${terr.name}` : " · No territory"} · Closer: {closerId ? names[closerId] ?? "—" : "none"}
        </div>
        <div className="row small" style={{ marginTop: 8, flexWrap: "wrap", gap: 6 }}>
          <span className={`chip ${site.tier === "tier1" ? "t1" : "t2"}`}>{site.tier === "tier1" ? "Tier 1" : "Tier 2"}</span>
          <span className="chip">{site.suburb} · {Math.round(site.site_m2).toLocaleString()} m²</span>
          {(site.crane_needed_3bed || site.crane_needed_2bed) && <span className="chip coral">Crane needed</span>}
          {site.do_not_knock && <span className="chip dark">Do not knock</span>}
          <span className="chip soft" title={scoreTip} aria-label={scoreTip}>Deal score {ds.score}/100</span>
        </div>
      </div>

      <div style={{ background: "#EEF5F0", borderRadius: 12, overflow: "hidden", padding: 8 }}
        dangerouslySetInnerHTML={{ __html: planSvg(plan, { width: 380, height: 220, product: n.best ?? "both" }).replace(/width="380" height="220"/, 'width="100%" style="display:block;border-radius:8px"') }} />

      <ProductCards n={n} settings={settings} />

      <div className="kv">
        <div>Status</div><div>{STATUS_LABEL[site.status] ?? site.status}</div>
        {(["3bed", "2bed"] as const).map((k) => [
          <div key={k + "l"}>All-in {k === "3bed" ? "3-bed" : "2-bed"}</div>,
          <div key={k + "v"} className="num" title={breakdown(k)}>{n[k].fits ? <>{nzd(n[k].allIn)}{n[k].crane && <span className="small muted" style={{ fontWeight: 400 }}> incl. crane</span>}</> : <span className="muted" style={{ fontWeight: 400 }}>doesn&apos;t fit</span>}</div>,
        ])}
        <div>Rent source</div>
        {rentSrc ? (
          <div className="tip" style={{ fontWeight: 600 }} onMouseEnter={flipTip} onFocus={flipTip}>
            <span className="tip-text" tabIndex={0} aria-describedby="rent-src-tip">{rentSrc.short}</span>
            <span className="tip-box" role="tooltip" id="rent-src-tip">{rentSrc.full}</span>
          </div>) : <div>—</div>}
        {site.tier !== "tier1" && <><div>Why Tier 2</div>
          <div title="The first Tier 1 rule this site fails, and how many Tier 1 rules it fails in all">
            {whyTier2Text({ t2: site.t2_reason ?? null, t2fails: site.t2_fail_count ?? null }) ?? <span className="muted" style={{ fontWeight: 400 }}>Not worked out yet</span>}
          </div></>}
        {site.last_activity_at && <><div>Last activity</div><div style={{ fontWeight: 400 }}>{fmt(site.last_activity_at)}</div></>}
        <div>Last knocked</div><div style={{ fontWeight: 400 }}>{site.last_door_at ? fmt(site.last_door_at) : "Never"}</div>
      </div>
      <details className="small muted" style={{ marginTop: -6 }}>
        <summary style={{ cursor: "pointer" }}>How all-in is worked out</summary>
        <p style={{ margin: "6px 0 0" }}>
          All-in = supplier price + site costs{settings.crane_cost ? " (+ crane where needed)" : ""} + council contribution ({site.ipa ? "Investment Priority Area" : "normal area"}{site.ipa_area ? `: ${site.ipa_area}` : ""}, {nzd(n["3bed"].costs.dc)}){` + PIM ${nzd(n["3bed"].costs.pim)} + Watercare ${nzd(n["3bed"].costs.igc)}${n["3bed"].costs.singleService ? " (single service)" : ""}`}. Hover a cost for the breakdown. Per week at {settings.rate}% over {settings.term_years} years.
        </p>
      </details>

      <a className="btn coral lg block" href={`/api/offer/${site.site_id}`} target="_blank" rel="noreferrer">Generate offer (PDF)</a>
      <SendOffer siteId={site.site_id} address={site.address} className="btn outline-green block" />
      <a className="btn block" href={`/api/agreement?site=${encodeURIComponent(site.site_id)}`} target="_blank" rel="noreferrer">Customer agreement (PDF)</a>
      <button className="btn block" style={{ minHeight: 44, borderRadius: 12, marginTop: -6 }} onClick={() => setAssigning(!assigning)} aria-expanded={assigning}>Assign or reassign closer</button>
      {assigning && (
        <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: -6 }}>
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
        </div>)}
      <div className="row small" style={{ flexWrap: "wrap", gap: 8, marginTop: -4 }}>
        <label className="row small" style={{ fontWeight: 600, gap: 6 }}>
          <input type="checkbox" checked={site.do_not_knock} onChange={(e) => update({ do_not_knock: e.target.checked })} /> Do not knock
        </label>
        <span style={{ flex: 1 }} />
        <a className="btn sm" href={`/o/${site.site_id}`} target="_blank" rel="noreferrer">QR page</a>
        {site.satellite && <a className="btn sm" href={site.satellite} target="_blank" rel="noreferrer">Satellite</a>}
      </div>
      {err && <p className="err" style={{ margin: 0 }}>{err}</p>}

      {leads.length > 0 && (
        <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14, fontSize: 13, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ fontWeight: 700 }}>Leads</div>
          {leads.map((l) => <div key={l.id} style={{ color: "#2E3B35" }}><b>{l.name}</b> {l.phone} · {l.source} · {l.status} · {new Date(l.created_at).toLocaleDateString("en-NZ")}</div>)}
        </div>)}

      <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14, fontSize: 13, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontWeight: 700 }}>Activity</div>
        {acts.length === 0 && <div className="muted">No activity yet.</div>}
        {acts.map((a) => (
          <div key={a.id} style={{ color: "#2E3B35" }}>
            {ACTIVITY_LABEL[a.type]} · {fmt(a.recorded_at ?? a.created_at)} · {a.closer_id ? names[a.closer_id] ?? "Closer" : "QR page"}
            {a.lat != null && <> · <a href={`https://www.google.com/maps?q=${a.lat},${a.lng}`} target="_blank" rel="noreferrer" title={`${a.lat.toFixed(5)}, ${a.lng!.toFixed(5)}${a.gps_accuracy != null ? ` ±${Math.round(a.gps_accuracy)} m` : ""}`}>GPS point</a></>}
            {a.closer_id && a.type !== "admin_note" && <> <KnockBadge m={a.distance_m} acc={a.gps_accuracy} refTo={a.distance_ref} s={knockSettings(settings)} explain /></>}
            {a.note && <div className="muted" style={{ marginTop: 2 }}>{a.note}</div>}
          </div>
        ))}
        <div className="row" style={{ marginTop: 4, gap: 6 }}>
          <input placeholder="Add an admin note…" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addNote()} />
          <button className="btn primary" onClick={addNote}>Add</button>
        </div>
      </div>
      <SiteExtras siteId={site.site_id} />
    </aside>
  );
}
