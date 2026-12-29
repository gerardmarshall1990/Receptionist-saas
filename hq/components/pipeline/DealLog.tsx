/**
 * The deal's log (deal_log, migration 25): stage moves, agreement uploads, lender pack downloads and sends (with the
 * email's outbox status), stuck alerts. Newest first.
 */
export interface DealLogRow {
  id: string; kind: string; note: string; created_at: string; from_stage: string | null; to_stage: string | null;
  profiles: { name: string | null } | null;
  messages: { status: string; error: string | null; to_address: string | null; sent_at: string | null } | null;
}
const KIND: Record<string, string> = { stage: "Stage", agreement: "Agreement", lender_pack_download: "Lender pack", lender_pack_sent: "Lender pack", stuck_alert: "Alert" };
const STATUS: Record<string, [string, string]> = {
  sent: ["Sent", "t1"], preview: ["Preview, not sent", "soft"], queued: ["Queued", "soft"], sending: ["Sending", "soft"],
  failed: ["Failed", "coral"], cancelled: ["Cancelled", "dark"], skipped: ["Skipped", "dark"],
};
const when = (t: string) => new Date(t).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default function DealLog({ rows }: { rows: DealLogRow[] }) {
  return (
    <div className="card pad" style={{ marginTop: 14 }} id="deal-log">
      <h3 style={{ marginBottom: 8 }}>Deal log</h3>
      {rows.length === 0 ? <p className="small muted">Nothing yet. Stage moves, the signed agreement and every lender pack sent or downloaded show here.</p> : (
        <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          {rows.map((r) => {
            const st = r.messages ? STATUS[r.messages.status] ?? [r.messages.status, "soft"] : null;
            return (
              <li key={r.id} className="small" style={{ display: "grid", gridTemplateColumns: "110px 92px minmax(0,1fr)", gap: 8, borderBottom: "1px solid var(--line)", paddingBottom: 8 }}>
                <span className="muted">{when(r.created_at)}</span>
                <span style={{ fontWeight: 700, color: r.kind === "stuck_alert" ? "var(--coral-dark)" : "var(--green)" }}>{KIND[r.kind] ?? r.kind}</span>
                <span style={{ overflowWrap: "anywhere" }}>{r.note}{r.profiles?.name ? <span className="muted"> · {r.profiles.name}</span> : null}
                  {st && <> <span className={`chip ${st[1]}`}>{st[0]}</span>{r.messages?.error && r.messages.status !== "sent" ? <span className="muted"> {r.messages.error}</span> : null}</>}</span>
              </li>);
          })}
        </ol>)}
    </div>
  );
}
