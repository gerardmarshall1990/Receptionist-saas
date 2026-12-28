"use client";
import { nzd } from "@/lib/finance";
import type { Summary } from "@/lib/summary";

/** One line of figures for the current filter, shown above both the map and the list. */
export default function SummaryBar({ s, statsLoaded }: { s: Summary; statsLoaded: boolean }) {
  const item = (label: string, value: React.ReactNode, title?: string) => (
    <span title={title} style={{ display: "inline-flex", gap: 6, alignItems: "baseline", whiteSpace: "nowrap" }}>
      <span className="muted">{label}</span><b className="num">{value}</b>
    </span>
  );
  const pending = statsLoaded ? null : "…";
  return (
    <div className="row small" role="status" aria-label="Summary for the current filter"
      style={{ flexWrap: "wrap", gap: "6px 18px", padding: "8px 24px", background: "var(--ivory)", borderBottom: "1px solid var(--line)" }}>
      {item("Sites", s.sites.toLocaleString())}
      {item("Tier 1 / Tier 2", `${s.t1.toLocaleString()} / ${s.t2.toLocaleString()}`)}
      {item("Avg net", s.avgNet == null ? "—" : `${nzd(s.avgNet)}/wk`, "Average left after running costs per week (sites with a best option)")}
      {item("Median net", s.medianNet == null ? "—" : `${nzd(s.medianNet)}/wk`, "Median left after running costs per week")}
      {item("Knocked", pending ?? (s.knockedPct == null ? "—" : `${s.knockedPct.toFixed(s.knockedPct > 0 && s.knockedPct < 1 ? 1 : 0)}%`),
        "Sites with any door contact recorded by a closer (anything but a flyer drop or an admin note), out of the sites shown")}
      {item("Leads", pending ?? s.leads.toLocaleString())}
      {item("Visits", pending ?? s.visits.toLocaleString(), "Booked site checks on these sites")}
      {item("Signed", pending ?? s.signed.toLocaleString(), "Sites with a live deal or a signed activity")}
    </div>
  );
}
