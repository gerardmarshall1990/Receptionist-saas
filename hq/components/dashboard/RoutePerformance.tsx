"use client";
/**
 * Dashboard → Routes: each closer's average doors a day, route size, route completion yesterday and over the last
 * 7 days, and a flag for anyone under the Settings threshold for the set number of route days running
 * (lib/performance.ts, lib/routePlan.ts). Data: closer_days() (admin only).
 */
import { useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { addDays, nzToday } from "@/lib/calendar";
import { byCloser, closerPerf, type DayRow, type PerfSettings } from "@/lib/performance";
import { avgDoors, routeSize, rs, type RouteSettings } from "@/lib/routePlan";
import type { Profile } from "@/lib/types";

export default function RoutePerformance({ closers, settings }: { closers: Profile[]; settings: Partial<RouteSettings> & PerfSettings }) {
  const sb = supabaseBrowser();
  const [rows, setRows] = useState<DayRow[] | null>(null);
  const [err, setErr] = useState("");
  const today = nzToday();
  useEffect(() => {
    sb.rpc("closer_days", { p_from: addDays(today, -56), p_to: today }).then(({ data, error }: { data: DayRow[] | null; error: { message: string } | null }) => {
      if (error) setErr(error.message); else setRows(data ?? []);
    });
  }, [sb, today]);
  const by = useMemo(() => byCloser(rows ?? []), [rows]);
  const people = closers.filter((c) => c.role === "closer" || by.has(c.id));
  const pct = Number(settings.perf_flag_pct ?? 50), need = Number(settings.perf_flag_days ?? 3), n = rs(settings, "route_auto_days");
  const cell = (v: number | null, note: string) => v == null
    ? <span className="muted small">{note}</span>
    : <span style={{ fontWeight: 800, color: v < pct ? "var(--coral-dark)" : "var(--green)" }} title={note}>{v}%</span>;
  const flagged = people.filter((p) => closerPerf(by.get(p.id) ?? [], today, settings).flagged).length;
  return (
    <div className="card pad">
      <div className="spread" style={{ alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <h2>Routes</h2>
        {flagged > 0 ? <span className="chip coral">{flagged} under {pct}% for {need} days</span> : <span className="small muted">Route completion = stops visited ÷ stops on the route</span>}
      </div>
      {err && <p className="err small">{err}</p>}
      <div style={{ overflowX: "auto", marginTop: 10 }}>
        <table className="data" style={{ minWidth: 560 }}>
          <thead><tr><th style={{ paddingLeft: 0 }}>Closer</th><th className="r" title={`Doors completed a day, last ${n} working days`}>Avg doors/day</th><th className="r">Route size</th>
            <th className="r">Yesterday</th><th className="r">Last 7 days</th><th style={{ paddingRight: 0 }}>Flag</th></tr></thead>
          <tbody>
            {!rows && !err && <tr><td colSpan={6} className="empty">Loading…</td></tr>}
            {rows && people.length === 0 && <tr><td colSpan={6} className="empty">No closers yet.</td></tr>}
            {rows && people.map((p) => {
              const mine = by.get(p.id) ?? [];
              const perf = closerPerf(mine, today, settings);
              const avg = avgDoors(mine.map((r) => ({ day: r.day, doors: r.doors })), n, addDays(today, 1));
              const size = routeSize(p, avg, settings);
              return (
                <tr key={p.id}>
                  <td style={{ paddingLeft: 0, fontWeight: 700 }}>{p.name || p.email}</td>
                  <td className="r num">{avg.avg == null ? <span className="muted">—</span> : <span title={`over ${avg.days} working day${avg.days === 1 ? "" : "s"}`}>{avg.avg.toFixed(1)}</span>}</td>
                  <td className="r num" title={size.note}>{size.size}{size.auto && <span className="chip soft" style={{ marginLeft: 6 }}>Auto</span>}</td>
                  <td className="r num">{cell(perf.yesterday.pct, perf.yesterday.note)}</td>
                  <td className="r num">{cell(perf.week.pct, perf.week.stops ? `${perf.week.visited} of ${perf.week.stops} over ${perf.week.days} route day${perf.week.days === 1 ? "" : "s"}` : "no route days")}</td>
                  <td style={{ paddingRight: 0 }}>{perf.flagged ? <span className="chip coral" title={perf.flagNote}>⚑ {perf.flagNote}</span> : perf.flagNote ? <span className="small muted">{perf.flagNote}</span> : <span className="muted">—</span>}</td>
                </tr>);
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted" style={{ margin: "10px 0 0" }}>
        A route day counts once the closer records a door that day; a day with a route but no doors shows as &quot;no doors&quot; and is left out.
        Flag: under {pct}% on {need} counted route days in a row (Settings). Avg doors/day = sites with a door outcome per working day, last {n} working days.
      </p>
    </div>
  );
}
