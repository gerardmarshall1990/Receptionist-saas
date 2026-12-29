"use client";
import { useEffect, useState } from "react";
import { nzd, PRODUCTS, productLabel, signedNzd, siteNumbers } from "@/lib/finance";
import { planSvg, type SitePlan } from "@/lib/plan";
import { enqueue, uuid } from "@/lib/offline";
import { ACTIVITY_LABEL, type ActivityType, type Settings } from "@/lib/types";
import { supabaseBrowser } from "@/lib/supabase/client";
import TagEditor from "@/components/team/TagEditor";
import FollowUps from "@/components/team/FollowUps";
import SendOffer from "@/components/offer/SendOffer";
import { NOT_INTERESTED_REASONS, REASON_LABEL, reasonError } from "@/lib/reasons";
import Navigate from "./Navigate";
import type { CloserSite } from "./CloserApp";

// order and wording from design/hq/CloserSite, plus the extra outcomes the app records
export const OUTCOMES: { type: string; label: string }[] = [
  { type: "lead", label: "Interested · lead" },
  { type: "visit_booked", label: "Book a visit" },
  { type: "no_answer", label: "No answer" },
  { type: "not_interested", label: "Not interested" },
  { type: "not_now", label: "Not now · maybe later" },
  { type: "renting_landlord_pack", label: "Renting · landlord pack" },
  { type: "no_hawkers", label: "No hawkers sign" },
  { type: "knocked", label: "Spoke · no lead" },
  { type: "flyer_delivered", label: "Flyer only" },
  { type: "signed", label: "Signed" },
];

/** Outcomes that capture the homeowner's details (need the full door screen). */
export const LEAD_OUTCOMES = ["lead", "visit_booked", "signed"];

export function position(): Promise<GeolocationPosition | null> {
  return new Promise((res) => {
    if (!("geolocation" in navigator)) return res(null);
    navigator.geolocation.getCurrentPosition(res, () => res(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 });
  });
}

/** Queue a door outcome (no lead details) with time and GPS: used by the door screen and the closer list. */
export async function logOutcome(siteId: string, meId: string, outcome: string, note: string | null): Promise<void> {
  const pos = await position();
  const gps = pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude, gps_accuracy: pos.coords.accuracy } : {};
  const cid = uuid();
  enqueue({ kind: "activity", id: cid, row: { client_id: cid, site_id: siteId, closer_id: meId, type: outcome, note: note?.trim() || null, recorded_at: new Date().toISOString(), ...gps } });
}

interface Hist { id: number; type: ActivityType; note: string | null; created_at: string; recorded_at: string | null; reason?: string | null }

export default function DoorView({ site, plan, settings, meId, stop, backLabel = "Route", onSaved, onBack, onTags }: {
  site: CloserSite; plan: SitePlan | null; settings: Settings; meId: string; stop: string | null; backLabel?: string;
  onSaved(outcome: string): void; onBack(): void; onTags?(tags: string[]): void;
}) {
  const n = siteNumbers(site, settings);
  const [outcome, setOutcome] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [lead, setLead] = useState({ name: "", phone: "", email: "", best_time: "" });
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const needsLead = LEAD_OUTCOMES.includes(outcome);
  // earlier notes and outcomes on this site (online; a saved copy offline)
  const [hist, setHist] = useState<Hist[]>([]);
  useEffect(() => {
    const key = `hq.hist.${site.site_id}`;
    try { setHist(JSON.parse(localStorage.getItem(key) ?? "[]")); } catch { setHist([]); }
    (async () => {
      const { data, error } = await supabaseBrowser().from("activities").select("id,type,note,created_at,recorded_at,reason")
        .eq("site_id", site.site_id).order("created_at", { ascending: false }).limit(8);
      if (error || !data) return;
      setHist(data as Hist[]); try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* full */ }
    })();
  }, [site.site_id]);

  async function save() {
    if (!outcome) return setErr("Pick an outcome.");
    if (needsLead && !lead.name.trim()) return setErr("Add the homeowner's name.");
    if (outcome === "visit_booked" && !when) return setErr("Pick the visit date and time.");
    const rErr = reasonError(outcome, outcome === "not_interested" ? reason : null, note);
    if (rErr) return setErr(rErr);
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
    enqueue({ kind: "activity", id: cid, row: { client_id: cid, site_id: site.site_id, closer_id: meId, type: outcome, note: note.trim() || null, recorded_at: now, ...gps,
      ...(outcome === "not_interested" ? { reason } : {}) } });
    if (outcome === "visit_booked" && leadId) {
      const vid = uuid();
      enqueue({ kind: "visit", id: vid, row: { id: vid, lead_id: leadId, closer_id: meId, scheduled_at: new Date(when).toISOString(), notes: note.trim() || null } });
    }
    setBusy(false);
    onSaved(outcome);
  }

  const best = n.best;
  const crane = site.crane_needed_3bed || site.crane_needed_2bed;
  return (
    <div>
      <div className="door-head bleed">
        <button className="back" onClick={onBack}>‹ {backLabel}{stop ? ` · stop ${stop}` : ""}</button>
        <div className="spread" style={{ alignItems: "flex-start", gap: 10 }}>
          <h1>{site.address.replace(/,? Auckland \d{4}$/, "")}</h1>
          <Navigate lat={site.lat} lon={site.lon} address={site.address} className="btn outline-green sm" />
        </div>
        <div style={{ fontSize: 13, color: "var(--ink-2)", marginTop: 2 }}>
          {site.suburb} · {Math.round(site.site_m2).toLocaleString()} m² · {site.tier === "tier1" ? "Tier 1" : "Tier 2"}{crane ? " · crane" : ""}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {site.do_not_knock && <div style={{ background: "var(--ink)", color: "var(--ivory)", borderRadius: 12, padding: "12px 14px" }}><b>Do not knock.</b> Flyer only.</div>}
        <div className="card" style={{ borderRadius: 14, padding: 12 }}>
          <div style={{ borderRadius: 8, overflow: "hidden" }}
            dangerouslySetInnerHTML={{ __html: planSvg(plan, { width: 520, height: 260, product: best ?? "both" }).replace(/width="520" height="260"/, 'width="100%" style="display:block"') }} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
          {PRODUCTS.map((k) => {
            const v = n[k];
            return (
              <div key={k} className={`door-prod ${best === k ? "best" : ""}`} style={{ opacity: v.fits ? 1 : 0.5 }}>
                <div className="t">{productLabel(k, settings)} · left over</div>
                <div className="v num">{v.fits ? (v.surplus == null ? "—" : `${signedNzd(v.surplus)}/wk`) : "Doesn't fit"}</div>
                {v.fits && <div className="r">Rent {nzd(v.rent)} · Loan {nzd(v.repayment)}</div>}
              </div>);
          })}
        </div>

        <div className="label">What happened?</div>
        <div className="outcomes">
          {OUTCOMES.map((o) => (
            <button key={o.type} className={`outcome ${outcome === o.type ? "on" : ""}`} aria-pressed={outcome === o.type} onClick={() => setOutcome(o.type)}>{o.label}</button>))}
        </div>
        {outcome === "not_interested" && (
          <div className="card grid" style={{ padding: 14, gap: 10, borderRadius: 12 }} role="group" aria-label="Why not interested?">
            <div className="label">Why not? (required)</div>
            <div className="outcomes">
              {NOT_INTERESTED_REASONS.map((r) => (
                <button key={r} type="button" className={`outcome ${reason === r ? "on" : ""}`} aria-pressed={reason === r} onClick={() => setReason(r)}>{REASON_LABEL[r]}</button>))}
            </div>
            {reason === "other" && <span className="small muted">Say why in the note below.</span>}
          </div>)}
        {needsLead && (
          <div className="card grid" style={{ padding: 14, gap: 10, borderRadius: 12 }}>
            <label className="field">Homeowner name<input value={lead.name} onChange={(e) => setLead({ ...lead, name: e.target.value })} autoComplete="off" /></label>
            <label className="field">Phone<input type="tel" value={lead.phone} onChange={(e) => setLead({ ...lead, phone: e.target.value })} /></label>
            <label className="field">Email<input type="email" value={lead.email} onChange={(e) => setLead({ ...lead, email: e.target.value })} /></label>
            <label className="field">Best time<input value={lead.best_time} onChange={(e) => setLead({ ...lead, best_time: e.target.value })} placeholder="e.g. weekday evenings" /></label>
            {outcome === "visit_booked" && <label className="field">Visit date and time<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>}
          </div>)}
        <label htmlFor="door-note" className="label">Note</label>
        <textarea id="door-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything HQ should know"
          style={{ borderRadius: 12, padding: "10px 12px", fontSize: 15, resize: "none", marginTop: -6 }} />
        {err && <p className="err" style={{ margin: 0 }}>{err}</p>}
        <div className="card" style={{ borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="label">Offer for the homeowner</div>
          <span className="small muted">Text or email them a link to this offer and its PDF (needs signal).</span>
          <SendOffer siteId={site.site_id} address={site.address} className="btn outline-green" block />
        </div>
        <div className="card" style={{ borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="label">Tags</div>
          <TagEditor siteId={site.site_id} initial={site.tags ?? []} offline onChange={onTags} />
        </div>
        <div className="card" style={{ borderRadius: 12, padding: 14 }}>
          <FollowUps siteId={site.site_id} meId={meId} admin={false} offline />
        </div>
        {hist.length > 0 && (
          <div className="card" style={{ borderRadius: 12, padding: 14, fontSize: 13, display: "flex", flexDirection: "column", gap: 6 }}>
            <div className="label">Earlier at this address</div>
            {hist.map((a) => (
              <div key={a.id}>
                <b>{a.type === "admin_note" ? "Note" : ACTIVITY_LABEL[a.type] ?? a.type}{a.reason ? ` · ${REASON_LABEL[a.reason] ?? a.reason}` : ""}</b> <span className="muted">· {new Date(a.recorded_at ?? a.created_at).toLocaleDateString("en-NZ", { day: "numeric", month: "short" })}</span>
                {a.note && <div className="muted" style={{ overflowWrap: "anywhere" }}>{a.note}</div>}
              </div>))}
          </div>)}
        <div style={{ fontSize: 11, color: "var(--ink-2)" }}>Time and GPS saved with every tap. Works offline: it syncs when you&apos;re back in signal.</div>
      </div>
      <div className="door-bar">
        <div>
          <a className="btn outline-green bigbtn" href={`/api/offer/${site.site_id}`} target="_blank" rel="noreferrer">Show offer</a>
          <button className="btn primary bigbtn" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save · next stop"}</button>
        </div>
      </div>
    </div>
  );
}
