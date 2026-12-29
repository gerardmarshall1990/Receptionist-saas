"use client";
/**
 * Settings → Messages log: every text, email and webhook the app generated (lead alerts, visit confirmations and
 * reminders, offers), with who it was for, the rendered text, and what happened (preview / sent / failed / skipped /
 * cancelled, with the reason). Preview mode until MESSAGES_LIVE=1 and the provider keys are set.
 */
import { useMemo, useState, useTransition } from "react";
import { runMessagesNow } from "@/app/(admin)/settings/messagesActions";
import { KIND_LABEL } from "@/lib/messages";

export interface MessageLogRow {
  id: string; kind: string; channel: string; recipient_type: string; to_address: string | null; subject: string | null; body: string | null;
  html: string | null; status: string; error: string | null; attempts: number; send_after: string; created_at: string; sent_at: string | null;
  provider_id: string | null; lead_id: string | null; site_id: string | null; profiles: { name: string } | null; sites: { address: string } | null;
}
export interface ModeInfo { label: string; live: boolean; sms: { live: boolean; missing: string[] }; email: { live: boolean; missing: string[] } }
const STATUS: Record<string, string> = { preview: "chip soft", sent: "chip t1", failed: "chip coral", queued: "chip dark", sending: "chip dark", skipped: "chip", cancelled: "chip" };
const CH: Record<string, string> = { sms: "Text", email: "Email", webhook: "Webhook" };
const when = (t: string) => new Date(t).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default function MessagesPanel({ rows, mode }: { rows: MessageLogRow[]; mode: ModeInfo }) {
  const [f, setF] = useState({ status: "", kind: "" });
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, start] = useTransition();
  const shown = useMemo(() => rows.filter((r) => (!f.status || r.status === f.status) && (!f.kind || r.kind === f.kind)), [rows, f]);
  const missing = [...new Set([...mode.sms.missing, ...mode.email.missing])];
  return (
    <div id="messages" className="card pad" style={{ marginTop: 16 }}>
      <div className="spread" style={{ alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <div><h2>Messages log</h2><div className="small muted">Texts (ClickSend), emails (Resend) and the AlphaCall webhook · last {rows.length}</div></div>
        <span className={mode.sms.live && mode.email.live ? "chip t1" : mode.live ? "chip dark" : "chip coral"}>{mode.sms.live && mode.email.live ? "Live" : mode.live ? "Partly live" : "Preview only"}</span>
      </div>
      <p className="small" style={{ margin: "10px 0" }}>{mode.label}.{missing.length > 0 && <> To send for real, add {missing.map((m, i) => <span key={m}>{i ? ", " : ""}<code>{m}</code></span>)} in Vercel (Project → Settings → Environment Variables) and redeploy.</>}</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select aria-label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} style={{ width: "auto" }}>
          <option value="">All statuses</option>{Object.keys(STATUS).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select aria-label="Kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} style={{ width: "auto" }}>
          <option value="">All messages</option>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn" disabled={busy} onClick={() => start(async () => setMsg((await runMessagesNow()).message))}>{busy ? "Working…" : "Send due messages now"}</button>
        {msg && <span className="small muted" role="status">{msg}</span>}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
        {shown.length === 0 && <div className="empty">No messages yet. They appear here as soon as a lead or visit is saved or an offer is sent.</div>}
        {shown.map((r) => (
          <div key={r.id} style={{ border: "1px solid var(--line)", borderRadius: 12 }}>
            <button className="spread" style={{ width: "100%", background: "none", border: 0, padding: "10px 12px", cursor: "pointer", font: "inherit", color: "inherit", textAlign: "left", gap: 10 }}
              aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
              <span style={{ minWidth: 0 }}>
                <b>{KIND_LABEL[r.kind] ?? r.kind}</b> <span className="muted small">· {CH[r.channel] ?? r.channel} to {r.recipient_type === "homeowner" ? "homeowner" : r.profiles?.name || r.recipient_type} · {r.to_address ?? "no address on file"}</span>
                <span className="small" style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {r.sites?.address ? `${r.sites.address.replace(/,? Auckland \d{4}$/, "")} · ` : ""}{r.subject || r.body || (r.status === "queued" ? `due ${when(r.send_after)}` : "(not rendered yet)")}
                </span>
                {r.error && <span className="small" style={{ display: "block", color: r.status === "failed" ? "var(--coral-dark)" : "var(--ink-2)" }}>{r.error}</span>}
              </span>
              <span style={{ textAlign: "right", flex: "none" }}><span className={STATUS[r.status] ?? "chip"}>{r.status}</span><span className="small muted" style={{ display: "block" }}>{when(r.sent_at ?? r.created_at)}</span></span>
            </button>
            {open === r.id && (
              <div style={{ borderTop: "1px solid var(--line)", padding: 12 }}>
                {r.body && <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13, margin: 0, background: "var(--ivory)", borderRadius: 10, padding: 12 }}>{r.body}</pre>}
                {r.html && <iframe title={`Email: ${r.subject ?? ""}`} sandbox="" srcDoc={r.html} style={{ width: "100%", height: 420, border: "1px solid var(--line)", borderRadius: 10, marginTop: 8, background: "var(--ivory)" }} />}
                <div className="small muted" style={{ marginTop: 8 }}>
                  Queued {when(r.created_at)}{r.status === "queued" ? ` · due ${when(r.send_after)}` : ""} · attempts {r.attempts}{r.provider_id ? ` · provider id ${r.provider_id}` : ""}
                  {r.lead_id && <> · <a href={`/leads#${r.lead_id}`}>lead</a></>}{r.site_id && <> · <a href={`/map?site=${encodeURIComponent(r.site_id)}`}>site</a></>}
                </div>
              </div>)}
          </div>))}
      </div>
    </div>
  );
}
