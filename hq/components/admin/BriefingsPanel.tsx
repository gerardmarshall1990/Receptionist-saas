"use client";
/**
 * Settings → Morning briefings: preview or live, what's missing, and the last day's emails as they were generated
 * (each rendered in a sandboxed frame), with "Generate now" (preview) / "Send now" (live) to run today's job.
 */
import { useState, useTransition } from "react";
import { runBriefingsNow } from "@/app/(admin)/settings/actions";

export interface BriefingRow {
  id: string; day: string; kind: "closer" | "admin"; email: string | null; subject: string; html: string; status: string;
  error: string | null; provider_id: string | null; sent_at: string | null; created_at: string; profiles: { name: string } | null;
}
const STATUS: Record<string, string> = { preview: "chip soft", sent: "chip t1", failed: "chip coral", sending: "chip dark", pending: "chip dark" };

export default function BriefingsPanel({ rows, mode, schedule }: {
  rows: BriefingRow[]; mode: { live: boolean; missing: string[]; label: string }; schedule: string;
}) {
  const [open, setOpen] = useState<string | null>(rows[0]?.id ?? null);
  const [msg, setMsg] = useState("");
  const [busy, start] = useTransition();
  const day = rows[0]?.day;
  const run = () => {
    if (mode.live && !confirm("Send today's briefings to every closer and admin now? Anyone already emailed today is skipped.")) return;
    start(async () => { const r = await runBriefingsNow(); setMsg(r.message); });
  };
  return (
    <div className="card pad" style={{ marginTop: 16 }}>
      <div className="spread" style={{ alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2>Morning briefings</h2>
          <div className="small muted">{schedule}</div>
        </div>
        <span className={mode.live ? "chip t1" : "chip coral"}>{mode.live ? "Live" : "Preview only"}</span>
      </div>
      <p className="small" style={{ margin: "10px 0" }}>{mode.live ? "Emails are sent through Resend." :
        <>Nothing is emailed yet: each briefing is saved here instead. To send for real, add {mode.missing.map((m, i) => <span key={m}>{i ? ", " : ""}<code>{m}</code></span>)} in Vercel (Project → Settings → Environment Variables) and redeploy.</>}</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button className={mode.live ? "btn coral" : "btn primary"} disabled={busy} onClick={run}>{busy ? "Working…" : mode.live ? "Send today's briefings now" : "Generate today's previews now"}</button>
        {msg && <span className="small muted" role="status">{msg}</span>}
      </div>
      <h3 style={{ margin: "16px 0 8px" }}>{day ? `Emails for ${new Date(`${day}T12:00:00Z`).toLocaleDateString("en-NZ", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}` : "No briefings yet"}</h3>
      {rows.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {rows.map((r) => (
            <div key={r.id} style={{ border: "1px solid var(--line)", borderRadius: 12 }}>
              <button className="spread" style={{ width: "100%", background: "none", border: 0, padding: "10px 12px", cursor: "pointer", font: "inherit", color: "inherit", textAlign: "left", gap: 10 }}
                aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                <span style={{ minWidth: 0 }}>
                  <b>{r.profiles?.name || "—"}</b> <span className="muted small">{r.kind === "admin" ? "admin summary" : "closer"} · {r.email ?? "no email on file"}</span>
                  <span className="small" style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.subject || "(not built)"}</span>
                  {r.error && <span className="small err" style={{ display: "block" }}>{r.error}</span>}
                </span>
                <span className={STATUS[r.status] ?? "chip"}>{r.status}</span>
              </button>
              {open === r.id && r.html && (
                <iframe title={`Briefing for ${r.profiles?.name ?? ""}`} sandbox="" srcDoc={r.html}
                  style={{ width: "100%", height: 560, border: 0, borderTop: "1px solid var(--line)", borderRadius: "0 0 12px 12px", background: "var(--ivory)" }} />)}
            </div>))}
        </div>)}
    </div>
  );
}
