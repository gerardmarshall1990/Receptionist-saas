"use client";
import { useState } from "react";
import { nzd, signedNzd, siteNumbers } from "@/lib/finance";
import { planSvg, type SitePlan } from "@/lib/plan";
import { enqueue, uuid } from "@/lib/offline";
import type { Settings } from "@/lib/types";
import type { CloserSite } from "./CloserApp";

const OUTCOMES: { type: string; label: string; hot?: boolean }[] = [
  { type: "knocked", label: "Spoke · no lead" },
  { type: "no_answer", label: "No answer" },
  { type: "not_interested", label: "Not interested" },
  { type: "renting_landlord_pack", label: "Renting · landlord pack" },
  { type: "no_hawkers", label: "No hawkers" },
  { type: "flyer_delivered", label: "Flyer only" },
  { type: "lead", label: "Lead", hot: true },
  { type: "visit_booked", label: "Visit booked", hot: true },
  { type: "signed", label: "Signed", hot: true },
];

function position(): Promise<GeolocationPosition | null> {
  return new Promise((res) => {
    if (!("geolocation" in navigator)) return res(null);
    navigator.geolocation.getCurrentPosition(res, () => res(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 });
  });
}

export default function DoorView({ site, plan, settings, meId, stop, onSaved, onBack }: {
  site: CloserSite; plan: SitePlan | null; settings: Settings; meId: string; stop: string | null;
  onSaved(outcome: string): void; onBack(): void;
}) {
  const n = siteNumbers(site, settings);
  const [outcome, setOutcome] = useState("");
  const [note, setNote] = useState("");
  const [lead, setLead] = useState({ name: "", phone: "", email: "", best_time: "" });
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const needsLead = ["lead", "visit_booked", "signed"].includes(outcome);

  async function save() {
    if (!outcome) return setErr("Pick an outcome.");
    if (needsLead && !lead.name.trim()) return setErr("Add the homeowner's name.");
    if (outcome === "visit_booked" && !when) return setErr("Pick the visit date and time.");
    setBusy(true); setErr("");
    const pos = await position();
    const now = new Date().toISOString();
    const gps = pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude, gps_accuracy: pos.coords.accuracy } : {};
    let leadId: string | null = null;
    if (needsLead) {
      leadId = uuid();
      enqueue({ kind: "lead", id: leadId, row: {
        id: leadId, site_id: site.site_id, source: "door", name: lead.name.trim(), phone: lead.phone.trim() || null,
        email: lead.email.trim() || null, best_time: lead.best_time.trim() || null, assigned_closer: meId,
        status: outcome === "signed" ? "won" : outcome === "visit_booked" ? "visit_booked" : "contacted",
        first_contact_at: now, notes: note.trim() || null,
      } });
    }
    const cid = uuid();
    enqueue({ kind: "activity", id: cid, row: { client_id: cid, site_id: site.site_id, closer_id: meId, type: outcome, note: note.trim() || null, recorded_at: now, ...gps } });
    if (outcome === "visit_booked" && leadId) {
      const vid = uuid();
      enqueue({ kind: "visit", id: vid, row: { id: vid, lead_id: leadId, closer_id: meId, scheduled_at: new Date(when).toISOString(), notes: note.trim() || null } });
    }
    setBusy(false);
    onSaved(outcome);
  }

  const best = n.best;
  return (
    <div>
      <div className="spread" style={{ marginBottom: 8 }}>
        <button className="btn ghost sm" onClick={onBack}>← Route</button>
        {stop && <span className="small muted">Stop {stop}</span>}
      </div>
      <h1 style={{ fontSize: 21, lineHeight: 1.2 }}>{site.address.replace(/ Auckland \d{4}$/, "")}</h1>
      <div className="row small muted" style={{ margin: "4px 0 10px", flexWrap: "wrap", gap: 6 }}>
        <span>{site.suburb}</span><span>·</span><span>{Math.round(site.site_m2).toLocaleString()} m²</span>
        <span className={`chip ${site.tier === "tier1" ? "t1" : "t2"}`}>{site.tier === "tier1" ? "Tier 1" : "Tier 2"}</span>
        {(site.crane_needed_3bed || site.crane_needed_2bed) && <span className="chip coral">Crane</span>}
      </div>
      {site.do_not_knock && <div className="card pad" style={{ background: "var(--ink)", color: "#fff", marginBottom: 10 }}><b>Do not knock.</b> Flyer only.</div>}
      <div style={{ borderRadius: 14, overflow: "hidden", border: "1px solid var(--line)", marginBottom: 10 }}
        dangerouslySetInnerHTML={{ __html: planSvg(plan, { width: 520, height: 300, product: best ?? "both" }).replace(/width="520" height="300"/, 'width="100%"') }} />
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        {(["3bed", "2bed"] as const).map((k) => {
          const v = n[k];
          return (
            <div key={k} className={`card ${best === k ? "best" : ""}`} style={{ flex: 1, padding: 10, opacity: v.fits ? 1 : 0.4 }}>
              <div className="spread"><b>{k === "3bed" ? "3-bed" : "2-bed"}</b>{best === k && <span className="tag-best">Best</span>}</div>
              <div style={{ fontSize: 24, fontWeight: 800, color: (v.surplus ?? 0) >= 0 ? "var(--green)" : "var(--coral-dark)" }}>{v.fits ? signedNzd(v.surplus) : "Doesn't fit"}</div>
              <div className="small muted">a week · rent {nzd(v.rent)} − repay {nzd(v.repayment)}</div>
            </div>);
        })}
      </div>
      <a className="btn bigbtn" href={`/api/offer/${site.site_id}`} target="_blank" rel="noreferrer" style={{ marginBottom: 14 }}>Show offer</a>

      <h3 style={{ marginBottom: 8 }}>What happened?</h3>
      <div className="outcomes" style={{ marginBottom: 12 }}>
        {OUTCOMES.map((o) => (
          <button key={o.type} className={`outcome ${o.hot ? "hot" : ""} ${outcome === o.type ? "on" : ""}`} onClick={() => setOutcome(o.type)}>{o.label}</button>))}
      </div>
      {needsLead && (
        <div className="card pad grid" style={{ marginBottom: 12 }}>
          <label className="field">Homeowner name<input value={lead.name} onChange={(e) => setLead({ ...lead, name: e.target.value })} autoComplete="off" /></label>
          <label className="field">Phone<input type="tel" value={lead.phone} onChange={(e) => setLead({ ...lead, phone: e.target.value })} /></label>
          <label className="field">Email<input type="email" value={lead.email} onChange={(e) => setLead({ ...lead, email: e.target.value })} /></label>
          <label className="field">Best time<input value={lead.best_time} onChange={(e) => setLead({ ...lead, best_time: e.target.value })} placeholder="e.g. weekday evenings" /></label>
          {outcome === "visit_booked" && <label className="field">Visit date and time<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>}
        </div>)}
      <label className="field" style={{ marginBottom: 12 }}>Note<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything HQ should know" /></label>
      {err && <p className="err">{err}</p>}
      <button className="btn coral bigbtn" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save · next stop"}</button>
      <p className="small muted" style={{ textAlign: "center" }}>Saved with the time and your GPS. Works offline: it syncs when you&apos;re back in signal.</p>
    </div>
  );
}
