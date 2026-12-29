"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { nzd } from "@/lib/finance";
import OverdueFollowUps from "./OverdueFollowUps";
import RoutePerformance from "./RoutePerformance";
import SuspiciousKnocks from "./SuspiciousKnocks";
import NotInterestedReasons from "./NotInterestedReasons";
import { ACTIVITY_LABEL, SOURCE_LABEL, type ActivityType, type Campaign, type Profile, type Territory } from "@/lib/types";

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

const WEEK = 7 * 86400e3;
const PIPE_COLOUR = ["#9CC2AA", "#5E9A78", "#1F4D3A", "#F2694B", "#B8432A"];
/** "$713k" for big sums (design), whole dollars below $10k */
const money = (v: number) => (Math.abs(v) >= 10000 ? `$${Math.round(v / 1000).toLocaleString()}k` : nzd(v));
const hoursAgo = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 3600e3));

/** "week 4 of 6" and the signed-vs-plan gap for a campaign with dates and a sales target. */
function campaignClock(c: Campaign | undefined, signed: number) {
  if (!c?.start_date) return { week: null as string | null, plan: null as string | null };
  const start = Date.parse(c.start_date), end = c.end_date ? Date.parse(c.end_date) + 86400e3 : null, now = Date.now();
  const weeks = end ? Math.max(1, Math.ceil((end - start) / WEEK)) : null;
  const wk = Math.max(1, Math.min(weeks ?? Infinity, Math.floor((now - start) / WEEK) + 1));
  const week = now < start ? "starts " + new Date(start).toLocaleDateString("en-NZ", { day: "numeric", month: "short" }) : `week ${wk}${weeks ? ` of ${weeks}` : ""}`;
  let plan: string | null = null;
  if (end && c.target_sales > 0 && now >= start) {
    const due = Math.round(c.target_sales * Math.min(1, (now - start) / (end - start)));
    const gap = signed - due;
    plan = gap > 0 ? `${gap} ahead of plan` : gap < 0 ? `${-gap} behind plan` : "on plan";
  }
  return { week, plan };
}

export default function DashboardApp({ campaigns, closers, territories = [], overdueHours = null, meId = null, routeSettings = null }: {
  campaigns: Campaign[]; closers: Profile[]; territories?: Pick<Territory, "id" | "name" | "closer_id" | "campaign_id">[]; overdueHours?: number | null;
  meId?: string | null; routeSettings?: Parameters<typeof RoutePerformance>[0]["settings"] | null;
}) {
  const sb = supabaseBrowser();
  const [campaign, setCampaign] = useState(campaigns[0]?.id ?? "");
  const [period, setPeriod] = useState<"week" | "campaign">("week");
  const [d, setD] = useState<Dash | null>(null);
  const [wk, setWk] = useState<Dash["totals"] | null>(null);
  const [reassigning, setReassigning] = useState<string | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const [main, week] = await Promise.all([
      sb.rpc("dashboard", { p_campaign: campaign || null, p_since: period === "week" ? weekStart().toISOString() : null }),
      period === "campaign" ? sb.rpc("dashboard", { p_campaign: campaign || null, p_since: weekStart().toISOString() }) : Promise.resolve(null),
    ]);
    if (main.error) setErr(main.error.message); else { setErr(""); setD(main.data as Dash); }
    setWk(week && !week.error ? (week.data as Dash).totals : null);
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
    if (error) setErr(error.message); else { setReassigning(null); load(); }
  }

  const t = d?.totals;
  const camp = campaigns.find((c) => c.id === campaign);
  const clock = campaignClock(camp, Number(t?.signed ?? 0));
  const names = Object.fromEntries(closers.map((c) => [c.id, c.name || c.email || "—"]));
  const terrOf = (id: string) => territories.filter((x) => x.closer_id === id && (!campaign || x.campaign_id === campaign)).map((x) => x.name).join(", ");
  const n = (v: unknown) => Number(v ?? 0).toLocaleString();
  const pipe = (d?.funnel ?? []).filter((f) => f.stage !== "Doors knocked").map((f) => ({ ...f, stage: f.stage === "Visits booked" ? "Visits" : f.stage }));
  const maxPipe = Math.max(1, ...pipe.map((f) => f.n));
  const eyebrow = [camp ? camp.name : "All activity", camp && clock.week, period === "week" ? "this week" : null].filter(Boolean).join(" · ");
  const headline = !t ? "Loading…" : `${n(t.signed)} signed${period === "week" ? " this week" : clock.plan ? `, ${clock.plan}` : ""}`;
  const extra = (k: "flyers" | "knocked") => (wk ? `+${n(wk[k])} this week` : period === "week" ? "since Monday" : "");
  return (
    <main className="main" style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
        <div>
          <div className="eyebrow">{eyebrow}</div>
          <h1 className="headline">{headline}</h1>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <select className="pill" aria-label="Campaign" value={campaign} onChange={(e) => setCampaign(e.target.value)} style={{ maxWidth: 260 }}>
            <option value="">All activity</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button className={`pill ${period === "week" ? "on" : ""}`} aria-pressed={period === "week"} onClick={() => setPeriod("week")}>This week</button>
          <button className={`pill ${period === "campaign" ? "on" : ""}`} aria-pressed={period === "campaign"} onClick={() => setPeriod("campaign")}>{campaign ? "Campaign" : "All time"}</button>
        </div>
      </div>
      {err && <p className="err" style={{ margin: 0 }}>{err}</p>}
      {!d || !t ? <div className="empty">Loading…</div> : <>
        <div className="kpis">
          <div className="kpi"><div className="l">Flyers delivered</div><div className="v num">{n(t.flyers)}</div><div className="s">{extra("flyers")}</div></div>
          <div className="kpi"><div className="l">Doors knocked</div><div className="v num">{n(t.knocked)}</div><div className="s">{extra("knocked")}</div></div>
          <div className="kpi"><div className="l">Leads</div><div className="v num">{n(t.leads)}</div>
            <div className="s">QR {n(t.leads_by_source.qr)} · door {n(t.leads_by_source.door)}</div></div>
          <div className="kpi"><div className="l">Visits booked</div><div className="v num">{n(t.visits)}</div>
            <div className="s">{t.leads ? `${Math.round((100 * t.visits) / t.leads)}% of leads` : "—"}</div></div>
          <div className="kpi dark"><div className="l">Signed</div><div className="v num">{n(t.signed)}</div><div className="s">{n(t.in_finance)} in finance</div></div>
          <div className="kpi coral"><div className="l">Fees to come</div><div className="v num" title={nzd(Number(t.fees_to_come))}>{money(Number(t.fees_to_come))}</div><div className="s">{money(Number(t.fees_received))} received</div></div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" }}>
          <div className="card pad" style={{ flex: "2 1 520px", minWidth: 0 }}>
            <div className="spread" style={{ alignItems: "baseline" }}><h2>Closers</h2><div className="small muted">Sorted by signed</div></div>
            <div style={{ overflowX: "auto", marginTop: 10 }}>
              <table className="data" style={{ minWidth: 560 }}>
                <thead><tr><th style={{ paddingLeft: 0 }}>Closer</th><th>Territory</th><th className="r">Knocked</th><th className="r">Leads</th><th className="r">Visits</th><th className="r">Signed</th><th className="r">Overdue</th><th className="r" title="signed ÷ leads">Conv.</th><th className="r" style={{ paddingRight: 0 }}>Last seen</th></tr></thead>
                <tbody>
                  {d.leaderboard.length === 0 && <tr><td colSpan={9} className="empty">No closers yet.</td></tr>}
                  {d.leaderboard.map((r) => (
                    <tr key={r.id}>
                      <td style={{ paddingLeft: 0, fontWeight: 700 }}>{r.name}{!r.active && <span className="chip" style={{ marginLeft: 6 }}>inactive</span>}</td>
                      <td>{terrOf(r.id) || <span className="muted">—</span>}</td>
                      <td className="r num">{n(r.knocked)}</td><td className="r num">{n(r.leads)}</td><td className="r num">{n(r.visits)}</td>
                      <td className="r num" style={{ fontWeight: 800, color: "var(--green)" }}>{n(r.signed)}</td>
                      <td className="r num" style={{ color: r.overdue ? "var(--coral-dark)" : undefined, fontWeight: r.overdue ? 800 : 400 }}>{n(r.overdue)}</td>
                      <td className="r num muted">{r.leads ? `${Math.round((100 * r.signed) / r.leads)}%` : "—"}</td>
                      <td className="r small muted" style={{ paddingRight: 0, whiteSpace: "nowrap" }}>{ago(r.last_seen)}</td>
                    </tr>))}
                </tbody>
              </table>
            </div>
            <p className="small muted" style={{ margin: "10px 0 0" }}>Doors knocked = every door outcome (not flyers or notes). Conv. = signed ÷ leads.</p>
          </div>

          <div style={{ flex: "1 1 300px", minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="card pad">
              <h2 style={{ marginBottom: 12 }}>Pipeline</h2>
              <div style={{ display: "flex", flexDirection: "column", gap: 9, fontSize: 13 }}>
                {pipe.map((f, i) => (
                  <div key={f.stage}>
                    <div className="spread"><span>{f.stage}</span><b className="num">{n(f.n)}</b></div>
                    <div style={{ height: 10, marginTop: 4, borderRadius: 4, background: PIPE_COLOUR[i] ?? "var(--green)", width: `${(100 * f.n) / maxPipe}%`, minWidth: f.n ? 4 : 0 }} />
                  </div>))}
              </div>
              {Object.keys(t.leads_by_source).length > 0 && (
                <div className="small muted" style={{ marginTop: 14 }}>
                  Leads by source: {Object.entries(t.leads_by_source).map(([s, v]) => `${SOURCE_LABEL[s] ?? s} ${v}`).join(" · ")}
                </div>)}
            </div>
            <div className="card pad">
              <div className="spread" style={{ alignItems: "baseline" }}>
                <h2>Overdue leads</h2>
                <span className="small" style={{ fontWeight: 700, color: d.overdue.length ? "var(--coral-dark)" : "var(--ink-2)" }}>{d.overdue.length}{overdueHours != null && ` over ${overdueHours} h`}</span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 12, fontSize: 13 }}>
                {d.overdue.length === 0 && <div className="muted">Nothing overdue.</div>}
                {d.overdue.map((o) => (
                  <div key={o.id}>
                    <div className="spread" style={{ gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        {o.site_id ? <a href={`/map?site=${o.site_id}`} style={{ fontWeight: 700, color: "var(--ink)", textDecoration: "none" }}>{o.address?.replace(/,? Auckland \d{4}$/, "") ?? "—"}{o.suburb && !o.address?.includes(o.suburb) ? `, ${o.suburb}` : ""}</a>
                          : <b>{o.name} (no address)</b>}
                        <div className="muted">{SOURCE_LABEL[o.source] ?? o.source} lead · {o.assigned_closer ? names[o.assigned_closer] ?? "closer" : "unassigned"} · {hoursAgo(o.assigned_at ?? o.created_at)} h{o.phone && <> · <a href={`tel:${o.phone}`}>{o.phone}</a></>}</div>
                      </div>
                      <button className="btn sm" style={{ minHeight: 36, padding: "0 12px" }} onClick={() => setReassigning(reassigning === o.id ? null : o.id)}>Reassign</button>
                    </div>
                    {reassigning === o.id && (
                      <select style={{ marginTop: 6 }} value={o.assigned_closer ?? ""} onChange={(e) => reassign(o.id, e.target.value)} autoFocus>
                        <option value="">— Unassigned —</option>{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}
                      </select>)}
                  </div>))}
              </div>
              {d.overdue.length > 0 && <p className="small muted" style={{ margin: "12px 0 0" }}>Reassigning restarts the overdue clock for the new closer.</p>}
            </div>
            {meId && <OverdueFollowUps meId={meId} closers={closers} />}
          </div>
        </div>

        {routeSettings && <RoutePerformance closers={closers} settings={routeSettings} />}
        <SuspiciousKnocks closers={closers} />
        <NotInterestedReasons closers={closers} />

        <div className="card pad">
          <div className="spread"><h2>Live feed</h2><span className="chip soft">● live</span></div>
          <ol style={{ listStyle: "none", margin: "10px 0 0", padding: 0, maxHeight: 420, overflowY: "auto" }}>
            {d.feed.length === 0 && <li className="empty">No activity yet.</li>}
            {d.feed.map((f) => (
              <li key={f.id} style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}>
                <div className="spread small"><b>{f.closer ?? "QR page"} · {ACTIVITY_LABEL[f.type]}</b><span className="muted">{ago(f.created_at)}</span></div>
                <div className="small"><a href={`/map?site=${f.site_id}`}>{f.address}</a> <span className="muted">{f.suburb}</span></div>
                {f.note && <div className="small muted">{f.note}</div>}
              </li>))}
          </ol>
        </div>
      </>}
    </main>
  );
}
