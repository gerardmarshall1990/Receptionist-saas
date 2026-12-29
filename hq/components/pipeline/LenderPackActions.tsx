"use client";
/**
 * Lender pack buttons on a deal: Download (PDF), and Email to lender — pick an active lender (Settings → Lenders),
 * edit the message (from the Settings template), send. The PDF goes as an attachment through the outbox (preview or
 * live, as for every message); the send and its status are logged on the deal.
 */
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DEFAULT_TEMPLATES, render, senderLine } from "@/lib/messages";
import { isEmail } from "@/lib/providers";
import { productLabel } from "@/lib/finance";
import type { Settings } from "@/lib/types";

export interface PackLender { id: string; name: string; contact_name: string; email: string; phone: string; active: boolean }

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function LenderPackActions({ deal, lenders, settings, address, customer, mailMode }: {
  deal: any; lenders: PackLender[]; settings: Settings; address: string; customer: string | null; mailMode: "live" | "preview" }) {
  const router = useRouter();
  const active = lenders.filter((l) => l.active);
  const [open, setOpen] = useState(false);
  const [lenderId, setLenderId] = useState<string>(() => active.find((l) => l.id === deal.lender_id && isEmail(l.email))?.id ?? active.find((l) => isEmail(l.email))?.id ?? "");
  const lender = active.find((l) => l.id === lenderId) ?? null;
  const vars = useMemo(() => ({
    lender: lender?.name, lender_contact: lender?.contact_name?.trim().split(/\s+/)[0] || lender?.name || "there",
    customer: customer || "our customer", address, product: productLabel(deal.product === "2bed" ? "2bed" : "3bed", settings),
    supplier: deal.supplier || "our supplier", company: settings.company_legal_name || "Plus One Homes", sender: senderLine(settings),
  }), [lender, customer, address, deal.product, deal.supplier, settings]);
  const tpl = (k: "tpl_lender_pack_email_subject" | "tpl_lender_pack_email") => settings[k] ?? DEFAULT_TEMPLATES[k];
  const [subject, setSubject] = useState<string | null>(null);   // null = follow the template
  const [body, setBody] = useState<string | null>(null);
  const subj = subject ?? render(tpl("tpl_lender_pack_email_subject"), vars).text;
  const text = body ?? render(tpl("tpl_lender_pack_email"), vars).text;
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState<"" | "download" | "send">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function download() {
    setBusy("download"); setMsg(null);
    try {
      const r = await fetch(`/api/lender-pack/${deal.id}`);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
      const blob = await r.blob();
      const name = /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? "Lender pack.pdf";
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      setMsg({ ok: true, text: `Downloaded ${name}` }); router.refresh();
    } catch (e) { setMsg({ ok: false, text: `Couldn't make the pack: ${(e as Error).message}` }); }
    setBusy("");
  }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!lender) return setMsg({ ok: false, text: "Choose a lender." });
    setBusy("send"); setMsg(null);
    try {
      const r = await fetch(`/api/lender-pack/${deal.id}/send`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ lender_id: lender.id, subject: subj, body: text, client_id: clientId }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      const st = j.message?.status as string | undefined;
      setMsg(st === "sent" ? { ok: true, text: `Sent to ${lender.name} (${j.message.to_address}) ✓` }
        : st === "preview" ? { ok: true, text: `Saved as a preview: nothing was emailed (messages aren't live). It's in the deal log and Settings → Messages.` }
        : st === "failed" ? { ok: false, text: `Failed: ${j.message.error ?? "unknown error"}` }
        : { ok: true, text: `Queued (${st ?? "pending"}): it goes out within a minute.` });
      setClientId(crypto.randomUUID()); setOpen(false); router.refresh();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy("");
  }

  return (
    <div className="card pad grid" id="lender-pack" style={{ alignContent: "start" }}>
      <h3>Lender pack</h3>
      <p className="small muted" style={{ margin: 0 }}>Deal summary with the customer&apos;s details as they gave them, site plan, cost breakdown and the signed agreement, in one PDF.</p>
      {!deal.agreement_path && <p className="small" style={{ margin: 0, color: "var(--coral-dark)", fontWeight: 700 }}>No signed agreement uploaded: the pack will say so.</p>}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" disabled={!!busy} onClick={download}>{busy === "download" ? "Making the PDF…" : "Download"}</button>
        <button type="button" className="btn primary" disabled={!!busy} aria-expanded={open} onClick={() => setOpen(!open)}>Email to lender</button>
      </div>
      {open && (
        <form onSubmit={send} className="grid" style={{ gap: 10, borderTop: "1px solid var(--line)", paddingTop: 12 }}>
          {active.length === 0 ? <p className="small err" style={{ margin: 0 }}>No active lenders. Add one in <a href="/settings#lender-list">Settings → Lenders</a>.</p> : <>
            <label className="field">Lender
              <select value={lenderId} onChange={(e) => setLenderId(e.target.value)} required>
                <option value="">Choose…</option>
                {active.map((l) => <option key={l.id} value={l.id} disabled={!isEmail(l.email)}>{l.name}{isEmail(l.email) ? ` · ${l.email}` : " (no email in Settings)"}</option>)}
              </select>
            </label>
            <label className="field">Subject<input value={subj} onChange={(e) => setSubject(e.target.value)} maxLength={200} required /></label>
            <label className="field">Message<textarea rows={9} value={text} onChange={(e) => setBody(e.target.value)} style={{ resize: "vertical", fontFamily: "inherit" }} required /></label>
            {(subject != null || body != null) && <button type="button" className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => { setSubject(null); setBody(null); }}>Reset to the Settings template</button>}
            <span className="small muted">The lender pack PDF is attached. {mailMode === "live" ? "Emails are live: this sends now." : "Preview mode: nothing is emailed until MESSAGES_LIVE=1 and the email keys are set; the send is still logged."}</span>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn primary" disabled={!!busy || !lender}>{busy === "send" ? "Making and sending…" : mailMode === "live" ? `Send to ${lender?.name ?? "lender"}` : "Save preview"}</button>
              <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
            </div>
          </>}
        </form>)}
      {msg && <span className={`small ${msg.ok ? "muted" : "err"}`} role="status">{msg.text}</span>}
    </div>
  );
}
