"use client";
/**
 * Dashboard → Not interested: why homeowners said no (asked on the door screen), by suburb and by closer, for a chosen
 * period. Data: not_interested_breakdown() (admins). "No reason given" = recorded before reasons were asked, or set
 * from the map rather than the door screen.
 */
import { useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { NOT_INTERESTED_REASONS, REASON_LABEL } from "@/lib/reasons";
import type { Profile } from "@/lib/types";

interface Row { reason: string; suburb: string; closer_id: string | null; n: number }
const PERIODS = [{ k: "7", label: "7 days" }, { k: "30", label: "30 days" }, { k: "90", label: "90 days" }, { k: "365", label: "12 months" }];
const COLS = [...NOT_INTERESTED_REASONS, "none"] as string[];

export function pivot(rows: Row[], by: (r: Row) => string): { key: string; total: number; cells: Record<string, number> }[] {
  const m = new Map<string, { key: string; total: number; cells: Record<string, number> }>();
  for (const r of rows) {
    const k = by(r);
    const e = m.get(k) ?? { key: k, total: 0, cells: {} };
    e.cells[r.reason] = (e.cells[r.reason] ?? 0) + r.n; e.total += r.n;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}

export default function NotInterestedReasons({ closers }: { closers: Profile[] }) {
  const sb = supabaseBrowser();
  const [days, setDays] = useState("30");
  const [by, setBy] = useState<"suburb" | "closer">("suburb");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    const to = new Date(Date.now() + 60e3), from = new Date(Date.now() - Number(days) * 86400e3);
    sb.rpc("not_interested_breakdown", { p_from: from.toISOString(), p_to: to.toISOString() })
      .then(({ data, error }: { data: Row[] | null; error: { message: string } | null }) => { if (error) setErr(error.message); else { setErr(""); setRows(data ?? []); } });
  }, [sb, days]);
  const names = useMemo(() => new Map(closers.map((c) => [c.id, c.name || c.email || "—"])), [closers]);
  const table = useMemo(() => pivot(rows ?? [], by === "suburb" ? (r) => r.suburb : (r) => (r.closer_id ? names.get(r.closer_id) ?? "Former closer" : "Admin / map")), [rows, by, names]);
  const totals = useMemo(() => pivot(rows ?? [], () => "All")[0], [rows]);
  const cols = COLS.filter((c) => (totals?.cells[c] ?? 0) > 0 || c !== "none");
  const pct = (n: number) => (totals?.total ? `${Math.round((100 * n) / totals.total)}%` : "");
  return (
    <div className="card pad">
      <div className="spread" style={{ alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <h2>Not interested: why</h2>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {PERIODS.map((p) => <button key={p.k} className={`pill ${days === p.k ? "on" : ""}`} style={{ height: 32 }} aria-pressed={days === p.k} onClick={() => setDays(p.k)}>{p.label}</button>)}
          <select aria-label="Break down by" value={by} onChange={(e) => setBy(e.target.value as "suburb" | "closer")} style={{ width: "auto", height: 32 }}>
            <option value="suburb">By suburb</option><option value="closer">By closer</option>
          </select>
        </div>
      </div>
      {err && <p className="err small">{err}</p>}
      {rows && totals && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap", margin: "10px 0 4px" }}>
          {cols.filter((c) => totals.cells[c]).map((c) => <span key={c} className={c === "none" ? "chip" : "chip soft"}>{REASON_LABEL[c]} <b className="num">{totals.cells[c]}</b> · {pct(totals.cells[c])}</span>)}
        </div>)}
      <div style={{ overflowX: "auto", marginTop: 8 }}>
        <table className="data" style={{ minWidth: 560 }}>
          <thead><tr><th style={{ paddingLeft: 0 }}>{by === "suburb" ? "Suburb" : "Closer"}</th>{cols.map((c) => <th key={c} className="r">{REASON_LABEL[c]}</th>)}<th className="r">Total</th></tr></thead>
          <tbody>
            {rows == null && !err && <tr><td colSpan={cols.length + 2} className="empty">Loading…</td></tr>}
            {rows && table.length === 0 && <tr><td colSpan={cols.length + 2} className="empty">No &quot;not interested&quot; outcomes in the last {PERIODS.find((p) => p.k === days)?.label}.</td></tr>}
            {table.slice(0, 15).map((r) => (
              <tr key={r.key}><td style={{ paddingLeft: 0 }}><b>{r.key}</b></td>
                {cols.map((c) => <td key={c} className="num r">{r.cells[c] ? r.cells[c] : <span className="muted">·</span>}</td>)}
                <td className="num r"><b>{r.total}</b></td></tr>))}
          </tbody>
        </table>
      </div>
      {table.length > 15 && <p className="small muted" style={{ margin: "6px 0 0" }}>Top 15 of {table.length} by count.</p>}
    </div>
  );
}
