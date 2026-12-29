"use client";
/**
 * "Send my offer": a button (door screen, site panel) that opens a dialog to text and/or email the homeowner their
 * offer: the QR page link and a signed PDF link (/api/offer/send). Prefills the mobile / email from the site's open
 * lead, if any. Needs the "Homeowner agreed to receive this" tick, which is logged in the site's activity.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { supabaseBrowser } from "@/lib/supabase/client";
import { checkOfferSend } from "@/lib/offerSend";
import { uuid } from "@/lib/offline";

interface Lead { id: string; name: string | null; phone: string | null; email: string | null }
interface Result { channel: string; status: string; error: string | null; to_address: string | null }
const STATUS: Record<string, string> = {
  sent: "Sent", preview: "Saved as a preview (messages aren't switched on yet, so nothing went out)", queued: "Queued: it goes within a minute",
  sending: "Sending", failed: "Failed", skipped: "Not sent", cancelled: "Not sent",
};

export default function SendOffer({ siteId, address, block = false, className = "btn" }: { siteId: string; address?: string; block?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={className} style={block ? { width: "100%" } : undefined} onClick={() => setOpen(true)}>Send my offer</button>
    {/* portal: the site panel is its own stacking context, so a fixed dialog inside it would sit under the map's toolbar */}
    {open && createPortal(<Dialog siteId={siteId} address={address} onClose={() => setOpen(false)} />, document.body)}
  </>;
}

function Dialog({ siteId, address, onClose }: { siteId: string; address?: string; onClose(): void }) {
  const [lead, setLead] = useState<Lead | null>(null);
  const [f, setF] = useState({ name: "", sms: "", email: "", bySms: true, byEmail: false, agreed: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<Result[] | null>(null);
  const [cid] = useState(() => uuid());
  useEffect(() => {
    supabaseBrowser().from("leads").select("id,name,phone,email").eq("site_id", siteId).not("status", "in", "(won,lost)")
      .order("created_at", { ascending: false }).limit(1).then(({ data }: { data: Lead[] | null }) => {
        const l = data?.[0];
        if (!l) return;
        setLead(l);
        setF((x) => ({ ...x, name: l.name ?? "", sms: l.phone ?? "", email: l.email ?? "", bySms: !!l.phone || !l.email, byEmail: !!l.email }));
      });
  }, [siteId]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  async function send() {
    const body = { site_id: siteId, lead_id: lead?.id ?? null, name: f.name, sms: f.bySms ? f.sms : null, email: f.byEmail ? f.email : null, agreed: f.agreed, client_id: cid };
    const c = checkOfferSend(body);
    if (!c.ok) return setErr(c.error);
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/offer/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = (await r.json().catch(() => ({}))) as { error?: string; messages?: Result[] };
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      setDone(j.messages ?? []);
    } catch (e) {
      setErr(navigator.onLine ? (e as Error).message : "You're offline. Sending an offer needs signal: try again when you're back online.");
    } finally { setBusy(false); }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Send my offer" onClick={onClose} className="compare-wrap"
      style={{ position: "fixed", inset: 0, background: "rgba(20,35,28,.45)", zIndex: 3000, display: "grid", placeItems: "center" }}>
      <div className="card compare-card" onClick={(e) => e.stopPropagation()} style={{ width: "min(460px, 100%)", overflow: "auto", boxShadow: "var(--shadow)" }}>
        <div className="spread" style={{ marginBottom: 6 }}>
          <h2>Send my offer</h2>
          <button className="btn ghost sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {address && <p className="small muted" style={{ margin: "0 0 12px" }}>{address.replace(/,? Auckland \d{4}$/, "")}</p>}
        {done ? (
          <div className="grid" style={{ gap: 10 }}>
            {done.map((m) => (
              <div key={m.channel} className="card" style={{ padding: 12, borderRadius: 12, borderColor: m.status === "failed" ? "var(--coral)" : undefined }}>
                <b>{m.channel === "sms" ? "Text" : "Email"} to {m.to_address}</b>
                <div className="small">{STATUS[m.status] ?? m.status}</div>
                {m.error && <div className="small muted" style={{ overflowWrap: "anywhere" }}>{m.error}</div>}
              </div>))}
            <p className="small muted" style={{ margin: 0 }}>Logged in the site&apos;s activity with the homeowner&apos;s agreement.</p>
            <button className="btn primary" onClick={onClose}>Done</button>
          </div>
        ) : (
          <div className="grid" style={{ gap: 10 }}>
            <p className="small" style={{ margin: 0 }}>Texts or emails the homeowner a link to their offer page and the offer PDF{lead ? `, using the details on their lead` : ""}.</p>
            <label className="field">Homeowner name (optional)<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="off" /></label>
            <label className="row" style={{ gap: 8, fontWeight: 700 }}><input type="checkbox" checked={f.bySms} onChange={(e) => setF({ ...f, bySms: e.target.checked })} /> Text</label>
            {f.bySms && <label className="field">Mobile<input type="tel" inputMode="tel" value={f.sms} onChange={(e) => setF({ ...f, sms: e.target.value })} placeholder="021 123 4567" /></label>}
            <label className="row" style={{ gap: 8, fontWeight: 700 }}><input type="checkbox" checked={f.byEmail} onChange={(e) => setF({ ...f, byEmail: e.target.checked })} /> Email</label>
            {f.byEmail && <label className="field">Email<input type="email" inputMode="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@example.nz" /></label>}
            <label className="row" style={{ gap: 10, alignItems: "flex-start", padding: 12, borderRadius: 12, background: f.agreed ? "var(--green-soft)" : "var(--coral-soft)", fontWeight: 700 }}>
              <input type="checkbox" checked={f.agreed} onChange={(e) => setF({ ...f, agreed: e.target.checked })} style={{ width: 22, height: 22, flex: "none" }} />
              <span>Homeowner agreed to receive this<span className="small muted" style={{ display: "block", fontWeight: 400 }}>Required. Logged with the send in the site&apos;s activity.</span></span>
            </label>
            {err && <p className="err" style={{ margin: 0 }}>{err}</p>}
            <button className="btn primary lg" disabled={busy || !f.agreed || (!f.bySms && !f.byEmail)} onClick={send}>{busy ? "Sending…" : "Send offer"}</button>
          </div>)}
      </div>
    </div>
  );
}
