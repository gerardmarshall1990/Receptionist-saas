"use client";
/**
 * Commission ledger (admin): every closer commission, supplier fee and lender referral fee created when a deal funded
 * (migration 26). Filter by month, kind, status and closer; mark paid / undo; set a blank amount; CSV of what's shown.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/client";
import { downloadText } from "@/lib/csv";
import { KIND_DIRECTION, KIND_LABEL, ledgerCsv, ledgerTotals, money, monthLabel, STATUS_LABEL, type LedgerKind, type LedgerRow, type LedgerStatus } from "@/lib/commissions";

const short = (a?: string | null) => (a ?? "").replace(/,? Auckland \d{4}$/, "");
const day = (t: string | null) => (t ? new Date(t).toLocaleDateString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", year: "numeric" }) : "—");

export default function CommissionsApp({ initial, people, error }: { initial: LedgerRow[]; people: { id: string; name: string; email: string | null }[]; error: string | null }) {
  const sb = supabaseBrowser();
  const [rows, setRows] = useState(initial);
  const [month, setMonth] = useState("");
  const [kind, setKind] = useState<"" | LedgerKind>("");
  const [status, setStatus] = useState<"" | LedgerStatus>("");
  const [closer, setCloser] = useState("");
  const [msg, setMsg] = useState(error ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const months = useMemo(() => [...new Set(rows.map((r) => r.month.slice(0, 10)))].sort().reverse(), [rows]);
  const closers = useMemo(() => people.filter((p) => rows.some((r) => r.payee_profile === p.id)), [people, rows]);
  const shown = rows.filter((r) => (!month || r.month.startsWith(month)) && (!kind || r.kind === kind) && (!status || r.status === status) && (!closer || r.payee_profile === closer));
  const out = ledgerTotals(shown.filter((r) => KIND_DIRECTION[r.kind] === "out"));
  const inn = ledgerTotals(shown.filter((r) => KIND_DIRECTION[r.kind] === "in"));

  async function patch(r: LedgerRow, p: Partial<LedgerRow>) {
    setBusy(r.id); setMsg("");
    const { data, error } = await sb.from("commissions").update(p).eq("id", r.id).select().single();
    setBusy(null);
    if (error) return setMsg(error.message);
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, ...data, amount: data.amount == null ? null : Number(data.amount) } : x)));
    setEditing(null);
  }
  function exportCsv() {
    const name = ["commissions", month.slice(0, 7), kind, status].filter(Boolean).join("-");
    downloadText(`${name}.csv`, ledgerCsv(shown));
  }

  return (
    <main className="main">
      <div className="pagehead">
        <div><div className="eyebrow">Created when a deal is marked Funded</div><h1>Commissions and fees</h1></div>
        <button className="btn" onClick={exportCsv} disabled={shown.length === 0}>Export CSV ({shown.length})</button>
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
        <select className="pill" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="">All months</option>{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        <select className="pill" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as LedgerKind | "")}>
          <option value="">All kinds</option>{(Object.keys(KIND_LABEL) as LedgerKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        <select className="pill" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as LedgerStatus | "")}>
          <option value="">Any status</option>{(Object.keys(STATUS_LABEL) as LedgerStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
        </select>
        <select className="pill" aria-label="Closer" value={closer} onChange={(e) => setCloser(e.target.value)}>
          <option value="">All closers</option>{closers.map((p) => <option key={p.id} value={p.id}>{p.name || p.email}</option>)}
        </select>
        {(month || kind || status || closer) && <button className="linkbtn" onClick={() => { setMonth(""); setKind(""); setStatus(""); setCloser(""); }}>Clear filters</button>}
      </div>
      <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", marginBottom: 14 }}>
        <div className="kpi"><div className="l">Commission to pay closers</div><div className="v num">{money(out.pending)}</div><div className="s">{out.notSet ? `${out.notSet} with no amount set` : "pending"}</div></div>
        <div className="kpi"><div className="l">Commission paid</div><div className="v num">{money(out.paid)}</div><div className="s">to closers</div></div>
        <div className="kpi coral"><div className="l">Fees to receive</div><div className="v num">{money(inn.pending)}</div><div className="s">{inn.notSet ? `${inn.notSet} with no amount set` : "supplier and lender, pending"}</div></div>
        <div className="kpi dark"><div className="l">Fees received</div><div className="v num">{money(inn.paid)}</div><div className="s">supplier and lender</div></div>
      </div>
      {msg && <p className="err">{msg}</p>}
      <div className="card" style={{ overflowX: "auto" }}>
        <table className="data" style={{ minWidth: 900 }}>
          <thead><tr><th>Month</th><th>Kind</th><th>Payee</th><th>Deal</th><th className="r">Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={7} className="empty">{rows.length === 0 ? "No funded deals yet. Rows appear here when a deal is marked Funded." : "Nothing matches these filters."}</td></tr>}
            {shown.map((r) => (
              <tr key={r.id} style={r.status === "cancelled" ? { opacity: 0.55 } : undefined}>
                <td className="small" style={{ whiteSpace: "nowrap" }}>{monthLabel(r.month)}</td>
                <td><b>{KIND_LABEL[r.kind]}</b><div className="small muted">{KIND_DIRECTION[r.kind] === "out" ? "we pay" : "we receive"}</div></td>
                <td>{r.payee_name ?? <span className="muted">not set</span>}</td>
                <td><Link href={`/deals/${r.deal_id}`}>{short(r.address) || "Deal"}</Link><div className="small muted">{r.suburb} · funded {day(r.funded_at ?? null)}</div></td>
                <td className="r num" style={{ whiteSpace: "nowrap" }}>
                  {editing === r.id ? (
                    <form onSubmit={(e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem("amt") as HTMLInputElement).value; patch(r, { amount: v === "" ? null : Number(v) }); }} className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
                      <input name="amt" type="number" min={0} step="0.01" defaultValue={r.amount ?? ""} autoFocus style={{ width: 110 }} aria-label="Amount ($)" />
                      <button className="btn sm primary" disabled={busy === r.id}>Save</button>
                      <button type="button" className="btn sm" onClick={() => setEditing(null)}>Cancel</button>
                    </form>
                  ) : r.amount == null ? <button className="btn sm" style={{ color: "var(--coral-dark)" }} onClick={() => setEditing(r.id)} disabled={r.status === "cancelled"}>Set the amount</button>
                    : <><b>{money(r.amount)}</b>{r.status === "pending" && <button className="linkbtn" style={{ marginLeft: 6 }} onClick={() => setEditing(r.id)}>edit</button>}</>}
                  <div><button className="linkbtn" style={{ fontWeight: 400, color: "var(--ink-2)" }} aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? "hide" : "how worked out"}</button></div>
                  {open === r.id && <div className="small" style={{ whiteSpace: "normal", textAlign: "left", maxWidth: 360, marginLeft: "auto", marginTop: 4, padding: 8, borderRadius: 8, background: "var(--ivory)" }}>{r.basis}</div>}
                </td>
                <td>
                  <span className={`chip ${r.status === "paid" ? "t1" : r.status === "cancelled" ? "dark" : "coral"}`}>{STATUS_LABEL[r.status]}</span>
                  {r.paid_at && <div className="small muted">{day(r.paid_at)}</div>}
                </td>
                <td className="r" style={{ whiteSpace: "nowrap" }}>
                  {r.status === "pending" && <button className="btn sm primary" disabled={busy === r.id || r.amount == null} title={r.amount == null ? "Set the amount first" : undefined}
                    onClick={() => patch(r, { status: "paid" })}>{KIND_DIRECTION[r.kind] === "out" ? "Mark paid" : "Mark received"}</button>}
                  {r.status === "paid" && <button className="btn sm" disabled={busy === r.id} onClick={() => patch(r, { status: "pending" })}>Undo</button>}
                </td>
              </tr>))}
          </tbody>
        </table>
      </div>
      <div className="card pad small" style={{ marginTop: 14 }}>
        <b>How each row is worked out</b>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18, lineHeight: 1.6 }}>
          <li><b>Closer commission</b>: the closer&apos;s commission on the Team page when it&apos;s above $0, otherwise Settings → Default commission. Plus the bonus of the highest
            Settings → bonus tier reached by the closer&apos;s funded deals in that NZ month, counting this deal (earlier deals that month keep their amount).</li>
          <li><b>Supplier fee</b>: the deal&apos;s supplier fee, otherwise Settings → Supplier fee default. <b>Lender referral fee</b>: the deal&apos;s lender fee, otherwise the lender&apos;s referral fee (Settings → Lenders), otherwise Settings → Lender fee default.</li>
          <li>When nothing is set the amount stays blank: it is left out of every total and the row asks you to set it. Paid needs an amount.</li>
          <li>A funded deal that is cancelled: its pending rows become Cancelled; paid rows stay paid. Funded again: they are worked out afresh.</li>
          <li>Ticking &quot;Commission paid&quot; on a deal and marking its closer row paid here are the same thing.</li>
        </ul>
      </div>
    </main>
  );
}
