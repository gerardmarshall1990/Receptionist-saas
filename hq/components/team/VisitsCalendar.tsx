"use client";
/**
 * Day / week calendar of booked site checks (visits), in New Zealand time.
 * mode="admin": every closer, with a closer filter; a visit opens /map?site=<id>.
 * mode="closer": the signed-in closer's own visits (RLS); a visit opens the door screen /closer?site=<id>.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { addDays, bucketByDay, dayLabel, dayRange, nzToday, nzTime, weekDays } from "@/lib/calendar";

export interface CalVisit {
  id: string; scheduled_at: string; outcome: string | null; notes: string | null; closer_id: string | null;
  leads: { name: string | null; phone: string | null; site_id: string | null; sites: { address: string; suburb: string } | null } | null;
}
const short = (a?: string | null) => (a ?? "").replace(/,? Auckland \d{4}$/, "");

export default function VisitsCalendar({ mode, meId, closers = [], initialView = "week", viewToggle = true }: {
  mode: "admin" | "closer"; meId: string; closers?: { id: string; name: string | null; email?: string | null }[]; initialView?: "day" | "week";
  viewToggle?: boolean;
}) {
  const sb = supabaseBrowser();
  const [view, setView] = useState<"day" | "week">(initialView);
  const [day, setDay] = useState(nzToday());
  const [closer, setCloser] = useState("");
  const [rows, setRows] = useState<CalVisit[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const days = useMemo(() => (view === "week" ? weekDays(day) : [day]), [view, day]);
  const names = Object.fromEntries(closers.map((c) => [c.id, c.name || c.email || "—"]));

  const load = useCallback(async () => {
    setLoading(true);
    const r = dayRange(days[0], days[days.length - 1]);
    let q = sb.from("visits").select("id,scheduled_at,outcome,notes,closer_id,leads(name,phone,site_id,sites(address,suburb))")
      .gte("scheduled_at", r.from.toISOString()).lt("scheduled_at", r.to.toISOString()).order("scheduled_at");
    if (mode === "closer") q = q.eq("closer_id", meId);
    else if (closer === "none") q = q.is("closer_id", null);
    else if (closer) q = q.eq("closer_id", closer);
    const { data, error } = await q;
    setLoading(false);
    if (error) return setErr(error.message);
    setErr(""); setRows((data ?? []) as unknown as CalVisit[]);
  }, [sb, days, mode, meId, closer]);
  useEffect(() => { load(); }, [load]);

  const buckets = useMemo(() => bucketByDay(rows, (v) => v.scheduled_at, days), [rows, days]);
  const step = view === "week" ? 7 : 1;
  const today = nzToday();
  const title = view === "week"
    ? `${dayLabel(days[0], { day: "numeric", month: "short" })} – ${dayLabel(days[6], { day: "numeric", month: "short", year: "numeric" })}`
    : dayLabel(day, { weekday: "long", day: "numeric", month: "long" });
  const href = (siteId: string) => (mode === "admin" ? `/map?site=${siteId}` : `/closer?site=${siteId}`);
  const wide = mode === "admin" && view === "week";

  const card = (v: CalVisit, full: boolean) => {
    const inner = (
      <>
        <div className="spread" style={{ gap: 6, alignItems: "baseline" }}>
          <b className="num">{nzTime(v.scheduled_at)}</b>
          {v.outcome && <span className="chip t1" style={{ fontSize: 10 }}>{v.outcome}</span>}
        </div>
        <div style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{short(v.leads?.sites?.address) || "No address"}</div>
        <div className="small muted" style={{ overflowWrap: "anywhere" }}>
          {v.leads?.name ?? "—"}{mode === "admin" && ` · ${v.closer_id ? names[v.closer_id] ?? "closer" : "unassigned"}`}
        </div>
        {full && v.leads?.phone && <div className="small">{v.leads.phone}</div>}
        {full && v.notes && <div className="small muted" style={{ marginTop: 2 }}>{v.notes}</div>}
      </>);
    const style: React.CSSProperties = { display: "block", padding: "8px 10px", borderRadius: 10, background: "var(--green-soft)", color: "var(--ink)", textDecoration: "none", fontSize: 13, borderLeft: "3px solid var(--green)" };
    return v.leads?.site_id
      ? <Link key={v.id} href={href(v.leads.site_id)} style={style} title="Open the site">{inner}</Link>
      : <div key={v.id} style={style}>{inner}</div>;
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "space-between" }}>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <button className="pill" aria-label="Previous" onClick={() => setDay(addDays(day, -step))}>‹</button>
          <button className={`pill ${days.includes(today) ? "on" : ""}`} onClick={() => setDay(today)}>Today</button>
          <button className="pill" aria-label="Next" onClick={() => setDay(addDays(day, step))}>›</button>
          <b style={{ alignSelf: "center", marginLeft: 4 }}>{title}</b>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {mode === "admin" && (
            <select className={`pill ${closer ? "on" : ""}`} aria-label="Closer" value={closer} onChange={(e) => setCloser(e.target.value)}>
              <option value="">All closers</option><option value="none">Unassigned</option>
              {closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}
            </select>)}
          {viewToggle && <>
            <button className={`pill ${view === "day" ? "on" : ""}`} aria-pressed={view === "day"} onClick={() => setView("day")}>Day</button>
            <button className={`pill ${view === "week" ? "on" : ""}`} aria-pressed={view === "week"} onClick={() => setView("week")}>Week</button>
          </>}
        </div>
      </div>
      {err && <p className="err" style={{ margin: 0 }}>{err}</p>}
      <div className="small muted">{loading ? "Loading…" : `${rows.length} ${rows.length === 1 ? "visit" : "visits"}`} · New Zealand time</div>
      <div style={wide
        ? { display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 8, overflowX: "auto" }
        : { display: "flex", flexDirection: "column", gap: 12 }}>
        {days.map((d) => (
          <div key={d} className={wide ? "card" : undefined} style={wide ? { padding: 8, minWidth: 120, minHeight: 160, borderColor: d === today ? "var(--coral)" : undefined } : undefined}>
            {(view === "week") && (
              <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 6, color: d === today ? "var(--coral-dark)" : "var(--green)" }}>
                {dayLabel(d)}{d === today ? " · today" : ""}
              </div>)}
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {buckets[d]?.length === 0 && <div className="small muted">{view === "day" ? "No visits booked." : "—"}</div>}
              {buckets[d]?.map((v) => card(v, view === "day" || !wide))}
            </div>
          </div>))}
      </div>
    </div>
  );
}
