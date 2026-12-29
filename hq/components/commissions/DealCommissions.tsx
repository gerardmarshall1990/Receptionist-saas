"use client";
/**
 * Deal page → Commission and fees: this deal's ledger rows (created when it's marked Funded, migration 26) with the
 * amount, how it was worked out and Mark paid / received. Before funding it says what will happen.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/client";
import { KIND_DIRECTION, KIND_LABEL, money, monthLabel, STATUS_LABEL, type LedgerRow } from "@/lib/commissions";

export default function DealCommissions({ dealId, stage }: { dealId: string; stage: string }) {
  const sb = supabaseBrowser();
  const [rows, setRows] = useState<LedgerRow[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const { data, error } = await sb.from("commissions").select("*").eq("deal_id", dealId).order("kind");
    if (error) setErr(error.message); else setRows(((data ?? []) as LedgerRow[]).map((r) => ({ ...r, amount: r.amount == null ? null : Number(r.amount) })) as LedgerRow[]);
  }, [sb, dealId]);
  useEffect(() => { void load(); }, [load, stage]);
  async function patch(id: string, p: Partial<LedgerRow>) {
    setErr("");
    const { error } = await sb.from("commissions").update(p).eq("id", id);
    if (error) return setErr(error.message);
    load();
  }
  return (
    <div className="card pad" style={{ marginTop: 14 }}>
      <div className="spread" style={{ alignItems: "baseline" }}><h3>Commission and fees</h3><Link href="/commissions" className="small">All commissions →</Link></div>
      {err && <p className="err small">{err}</p>}
      {rows && rows.length === 0 && <p className="small muted" style={{ margin: "6px 0 0" }}>
        When this deal is marked Funded the closer&apos;s commission, the supplier fee and the lender referral fee are added here and to Commissions, from the closer&apos;s profile, the deal and Settings.</p>}
      {rows && rows.length > 0 && (
        <table className="data" style={{ marginTop: 8 }}>
          <thead><tr><th style={{ paddingLeft: 0 }}>Kind</th><th>Payee</th><th className="r">Amount</th><th>Status</th><th style={{ paddingRight: 0 }}></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td style={{ paddingLeft: 0 }}><b>{KIND_LABEL[r.kind]}</b><div className="small muted">{monthLabel(r.month)} · {r.basis}</div></td>
              <td>{r.payee_name ?? <span className="muted">not set</span>}</td>
              <td className="r num">{r.amount == null ? <span style={{ color: "var(--coral-dark)", fontWeight: 700 }}>not set</span> : money(r.amount)}</td>
              <td><span className={`chip ${r.status === "paid" ? "t1" : r.status === "cancelled" ? "dark" : "coral"}`}>{STATUS_LABEL[r.status]}</span></td>
              <td className="r" style={{ paddingRight: 0, whiteSpace: "nowrap" }}>
                {r.status === "pending" && r.amount == null && <Link className="btn sm" href="/commissions">Set the amount</Link>}
                {r.status === "pending" && r.amount != null && <button className="btn sm primary" onClick={() => patch(r.id, { status: "paid" })}>{KIND_DIRECTION[r.kind] === "out" ? "Mark paid" : "Mark received"}</button>}
                {r.status === "paid" && <button className="btn sm" onClick={() => patch(r.id, { status: "pending" })}>Undo</button>}
              </td>
            </tr>))}
          </tbody>
        </table>)}
    </div>
  );
}
