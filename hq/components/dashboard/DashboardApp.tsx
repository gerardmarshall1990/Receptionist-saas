"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { nzd } from "@/lib/finance";
import { ACTIVITY_LABEL, SOURCE_LABEL, type ActivityType, type Campaign, type Profile } from "@/lib/types";

interface Dash {
  totals: { flyers: number; knocked: number; leads: number; leads_by_source: Record<string, number>; visits: number; signed: number; in_finance: number; funded: number; fees_to_come: number; fees_received: number };
  funnel: { stage: string; n: number }[];
  leaderboard: { id: string; name: string; active: boolean; knocked: number; leads: number; visits: number; signed: number; overdue: number; last_seen: string | null }[];
  overdue: { id: string; name: string; phone: string; source: string; created_at: string; assigned_at: string | null; assigned_closer: string | null; site_id: string | null; address: string | null; suburb: string | null }[];
  feed: { id: number; type: ActivityType; note: string | null; created_at: string; site_id: string; address: string; suburb: string; closer: string | null }[];
}

function weekStart() {
  const d = new Date(); const day = (d.getDay() + 6) % 7; // Monday
  d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - day); return d;
}
const ago = (iso: string | null) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export default function DashboardApp({ campaigns, closers }: { campaigns: Campaign[]; closers: Profile[] }) {
  const sb = supabaseBrowser();
  const [campaign, setCampaign] = useState(campaigns[0]?.id ?? "");
  const [period, setPeriod] = useState<"week" | "campaign">("week");
  const [d, setD] = useState<Dash | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await sb.rpc("dashboard", { p_campaign: campaign || null, p_since: period === "week" ? weekStart().toISOString() : null });
    if (error) setErr(error.message); else { setErr(""); setD(data as Dash); }
  }, [sb, campaign, period]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const soon = () => { if (!t) t = setTimeout(() => { t = null; load(); }, 1500); };
    const ch = sb.channel("dash-live")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "activities" }, soon)
      .on("postgres_changes", { event: "*", schema: "public", table: "leads" }, soon)
      .subscribe();
    return () => { sb.removeChannel(ch); if (t) clearTimeout(t); };
  }, [sb, load]);

  async function reassign(leadId: string, closer: string) {
    const { error } = await sb.from("leads").update({ assigned_closer: closer || null }).eq("id", leadId);
    if (error) setErr(error.message); else load();
  }

  const t = d?.totals;
  const maxFunnel = Math.max(1, ...(d?.funnel.map((f) => f.n) ?? [1]));
  return (
    <main className="main">
      <div className="pagehead">
        <h1>Dashboard</h1>
        <div className="row">
          <select value={campaign} onChange={(e) => setCampaign(e.target.value)} style={{ width: 240 }}>
            <option value="">All activity</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="row" style={{ gap: 0 }}>
            <button className={`btn sm ${period === "week" ? "primary" : ""}`} style={{ borderRadius: "8px 0 0 8px" }} onClick={() => setPeriod("week")}>This week</button>
            <button className={`btn sm ${period === "campaign" ? "primary" : ""}`} style={{ borderRadius: "0 8px 8px 0" }} onClick={() => setPeriod("campaign")}>{campaign ? "Whole campaign" : "All time"}</button>
          </div>
        </div>
      </div>
      {err && <p className="err">{err}</p>}
      {!d ? <div className="empty">Loading…</div> : <>
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", marginBottom: 16 }}>
          {[["Flyers delivered", t!.flyers], ["Doors knocked", t!.knocked], ["Leads", t!.leads], ["Visits booked", t!.visits],
            ["Signed", t!.signed], ["In finance", t!.in_finance], ["Funded", t!.funded]].map(([l, v]) => (
            <div key={l as string} className="card kpi"><div className="l">{l}</div><div className="v num">{Number(v).toLocaleString()}</div></div>))}
          <div className="card kpi"><div className="l">Fees to come</div><div className="v num" style={{ color: "var(--coral-dark)" }}>{nzd(Number(t!.fees_to_come))}</div></div>
          <div className="card kpi"><div className="l">Fees received</div><div className="v num" style={{ color: "var(--green)" }}>{nzd(Number(t!.fees_received))}</div></div>
        </div>

        <div className="grid" style={{ gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr)", marginBottom: 16 }}>
          <div className="card">
            <div className="pad spread"><h2>Closer leaderboard</h2></div>
            <table className="data">
              <thead><tr><th>Closer</th><th>Knocked</th><th>Leads</th><th>Visits</th><th>Signed</th><th>Conversion</th><th>Overdue</th><th>Last seen</th></tr></thead>
              <tbody>
                {d.leaderboard.length === 0 && <tr><td colSpan={8} className="empty">No closers yet.</td></tr>}
                {d.leaderboard.map((r, i) => (
                  <tr key={r.id}>
                    <td><b>{i + 1}. {r.name}</b>{!r.active && <span className="chip" style={{ marginLeft: 6 }}>inactive</span>}</td>
                    <td className="num">{r.knocked}</td><td className="num">{r.leads}</td><td className="num">{r.visits}</td>
                    <td className="num" style={{ fontWeight: 800 }}>{r.signed}</td>
                    <td className="num" title="signed ÷ leads">{r.leads ? `${Math.round((100 * r.signed) / r.leads)}%` : "—"}</td>
                    <td className="num" style={{ color: r.overdue ? "var(--coral-dark)" : undefined, fontWeight: r.overdue ? 800 : 400 }}>{r.overdue}</td>
                    <td className="small muted">{ago(r.last_seen)}</td>
                  </tr>))}
              </tbody>
            </table>
            <p className="small muted pad" style={{ margin: 0 }}>Conversion = signed ÷ leads. Doors knocked = every door outcome (not flyers or notes).</p>
          </div>
          <div className="card pad">
            <h2 style={{ marginBottom: 12 }}>Pipeline</h2>
            {d.funnel.map((f) => (
              <div key={f.stage} style={{ marginBottom: 8 }}>
                <div className="spread small"><span>{f.stage}</span><b className="num">{f.n.toLocaleString()}</b></div>
                <div style={{ height: 10, background: "var(--ivory-2)", borderRadius: 5 }}>
                  <div style={{ height: 10, width: `${(100 * f.n) / maxFunnel}%`, background: f.stage === "Funded" ? "var(--green)" : "var(--coral)", borderRadius: 5, minWidth: f.n ? 4 : 0 }} />
                </div>
              </div>))}
            <h3 style={{ margin: "16px 0 8px" }}>Leads by source</h3>
            {Object.keys(t!.leads_by_source).length === 0 && <p className="small muted">None yet.</p>}
            {Object.entries(t!.leads_by_source).map(([s, n]) => <div key={s} className="spread small" style={{ padding: "2px 0" }}><span>{SOURCE_LABEL[s] ?? s}</span><b>{n}</b></div>)}
          </div>
        </div>

        <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" }}>
          <div className="card">
            <div className="pad"><h2>Overdue leads <span className="chip coral">{d.overdue.length}</span></h2><p className="small muted" style={{ margin: "4px 0 0" }}>No first contact within the overdue window (Settings).</p></div>
            <table className="data">
              <thead><tr><th>Lead</th><th>Address</th><th>Waiting</th><th>Reassign</th></tr></thead>
              <tbody>
                {d.overdue.length === 0 && <tr><td colSpan={4} className="empty">Nothing overdue.</td></tr>}
                {d.overdue.map((o) => (
                  <tr key={o.id}>
                    <td><b>{o.name}</b><div className="small muted">{o.phone} · {SOURCE_LABEL[o.source]}</div></td>
                    <td className="small">{o.address ?? "—"}<div className="muted">{o.suburb}</div></td>
                    <td className="small">{ago(o.assigned_at ?? o.created_at)}</td>
                    <td><select value={o.assigned_closer ?? ""} onChange={(e) => reassign(o.id, e.target.value)}>
                      <option value="">— Unassigned —</option>{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}</select></td>
                  </tr>))}
              </tbody>
            </table>
            <p className="small muted pad" style={{ margin: 0 }}>Reassigning restarts the overdue clock for the new closer.</p>
          </div>
          <div className="card">
            <div className="pad spread"><h2>Live feed</h2><span className="chip t1">● live</span></div>
            <ol style={{ listStyle: "none", margin: 0, padding: "0 18px 12px", maxHeight: 520, overflowY: "auto" }}>
              {d.feed.length === 0 && <li className="empty">No activity yet.</li>}
              {d.feed.map((f) => (
                <li key={f.id} style={{ padding: "8px 0", borderTop: "1px solid var(--ivory-2)" }}>
                  <div className="spread small"><b>{f.closer ?? "QR page"} · {ACTIVITY_LABEL[f.type]}</b><span className="muted">{ago(f.created_at)}</span></div>
                  <div className="small"><a href={`/map?site=${f.site_id}`}>{f.address}</a> <span className="muted">{f.suburb}</span></div>
                  {f.note && <div className="small muted">{f.note}</div>}
                </li>))}
            </ol>
          </div>
        </div>
      </>}
    </main>
  );
}
