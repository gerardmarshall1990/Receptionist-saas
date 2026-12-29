/**
 * Admin home: what needs a look today, from one call (admin_today(), migration 26). Every item links to where it's handled:
 * leads → /leads#<id>, deals → /deals/<id>, knocks → the site on the map, visits → the lead.
 */
import Link from "next/link";
import { requireAdmin } from "@/lib/session";
import { dayLabel } from "@/lib/calendar";
import { knockSettings, nzShort } from "@/lib/knock";
import KnockBadge from "@/components/map/KnockBadge";
import { ACTIVITY_LABEL, DEAL_STAGE_LABEL, SOURCE_LABEL } from "@/lib/types";

export const metadata = { title: "Today" };
export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */
type T = {
  today: string; overdue_hours: number; knocks_since: string; amber_m: number; red_m: number; max_accuracy_m: number;
  overdue_leads: any[]; stuck_deals: any[]; cooling_off_today: any[]; suspicious: any[]; visits_today: any[];
};
const short = (a?: string | null) => (a ?? "").replace(/,? Auckland \d{4}$/, "");
const time = (t: string) => new Date(t).toLocaleTimeString("en-NZ", { timeZone: "Pacific/Auckland", hour: "numeric", minute: "2-digit", hour12: true }).replace(" ", "");
const hrs = (h: number) => (h < 48 ? `${h} h` : `${Math.floor(h / 24)} d`);

function Section({ id, title, n, note, empty, children }: { id: string; title: string; n: number; note: string; empty: string; children: React.ReactNode }) {
  return (
    <section className="card pad" aria-labelledby={id} style={{ minWidth: 0 }}>
      <div className="spread" style={{ alignItems: "baseline" }}>
        <h2 id={id}>{title}</h2>
        <span className="num" style={{ fontWeight: 800, fontSize: 20, color: n ? "var(--coral-dark)" : "var(--ink-2)" }}>{n}</span>
      </div>
      <p className="small muted" style={{ margin: "2px 0 10px" }}>{note}</p>
      {n === 0 ? <div className="muted small" style={{ padding: "6px 0" }}>{empty}</div>
        : <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" }}>{children}</ul>}
    </section>
  );
}
function Item({ href, title, sub, right }: { href: string; title: React.ReactNode; sub: React.ReactNode; right?: React.ReactNode }) {
  return (
    <li style={{ borderTop: "1px solid var(--line)" }}>
      <Link href={href} className="spread" style={{ padding: "9px 0", gap: 10, color: "var(--ink)", textDecoration: "none", alignItems: "flex-start" }}>
        <span style={{ minWidth: 0 }}>
          <b style={{ display: "block", overflowWrap: "anywhere" }}>{title}</b>
          <span className="small muted" style={{ display: "block" }}>{sub}</span>
        </span>
        {right && <span className="small" style={{ flex: "none", textAlign: "right" }}>{right}</span>}
      </Link>
    </li>
  );
}

export default async function TodayPage() {
  const { supabase, profile } = await requireAdmin();
  const { data, error } = await supabase.rpc("admin_today");
  const t = data as T | null;
  if (error || !t) return <main className="main"><h1>Today</h1><p className="err">{error?.message ?? "Couldn't load today."}</p></main>;
  const ks = knockSettings({ knock_amber_m: t.amber_m, knock_red_m: t.red_m, knock_max_accuracy_m: t.max_accuracy_m });
  const total = t.overdue_leads.length + t.stuck_deals.length + t.cooling_off_today.length + t.suspicious.length;
  const counts: [string, string, number][] = [
    ["#today-overdue", "Overdue leads", t.overdue_leads.length], ["#today-stuck", "Deals stuck", t.stuck_deals.length],
    ["#today-cooling", "Cooling-off ends", t.cooling_off_today.length], ["#today-knocks", "Suspicious knocks", t.suspicious.length],
    ["#today-visits", "Visits today", t.visits_today.length],
  ];
  return (
    <main className="main" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="pagehead" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">{dayLabel(t.today, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</div>
          <h1>Today{profile.name ? <span className="muted">, {profile.name.split(" ")[0]}</span> : null}</h1>
          <div className="muted">{total === 0 ? "Nothing needs a look right now." : `${total} ${total === 1 ? "thing needs" : "things need"} a look`} · {t.visits_today.length} {t.visits_today.length === 1 ? "visit" : "visits"} booked today</div>
        </div>
      </div>
      <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        {counts.map(([href, l, n]) => (
          <a key={href} href={href} className={`kpi ${n && href !== "#today-visits" ? "coral" : ""}`} style={{ textDecoration: "none", color: "inherit" }}>
            <div className="l">{l}</div><div className="v num">{n}</div>
          </a>))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16, alignItems: "start" }}>
        <Section id="today-overdue" title="Overdue leads" n={t.overdue_leads.length} empty="No overdue leads."
          note={`New leads with no first contact ${t.overdue_hours} h after they were assigned (Settings → Lead overdue after).`}>
          {t.overdue_leads.map((l) => (
            <Item key={l.id} href={`/leads#${l.id}`} title={l.name || "No name"}
              sub={<>{short(l.address) || "No address"} · {SOURCE_LABEL[l.source] ?? l.source} · {l.closer ?? "unassigned"}{l.phone ? ` · ${l.phone}` : ""}</>}
              right={<span style={{ color: "var(--coral-dark)", fontWeight: 700 }}>{hrs(l.hours)} waiting</span>} />))}
        </Section>
        <Section id="today-stuck" title="Deals stuck in a stage" n={t.stuck_deals.length} empty="No deal is past its stage's line."
          note="Days in the current stage at or past its alert line (Settings: site check, finance, approved to funded).">
          {t.stuck_deals.map((d) => (
            <Item key={d.id} href={`/deals/${d.id}`} title={short(d.address) || "Deal"}
              sub={<>{DEAL_STAGE_LABEL[d.stage] ?? d.stage} · {d.closer ?? "no closer"}</>}
              right={<><b style={{ color: "var(--coral-dark)" }}>{d.days_in_stage} days</b><div className="muted">line {d.limit_days}</div></>} />))}
        </Section>
        <Section id="today-cooling" title="Cooling-off ends today" n={t.cooling_off_today.length} empty="No cooling-off period ends today."
          note="Signed deals whose cooling-off ends today: they can move to finance from tomorrow.">
          {t.cooling_off_today.map((d) => (
            <Item key={d.id} href={`/deals/${d.id}`} title={short(d.address) || "Deal"}
              sub={<>{DEAL_STAGE_LABEL[d.stage] ?? d.stage} · {d.closer ?? "no closer"} · signed {d.signed_at ? dayLabel(new Date(d.signed_at).toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" })) : "—"}</>} />))}
        </Section>
        <Section id="today-knocks" title="Suspicious knocks" n={t.suspicious.length} empty="No flagged knocks since yesterday morning."
          note={`Since the start of yesterday: amber over ${ks.knock_amber_m} m from the house or GPS worse than ${ks.knock_max_accuracy_m} m, red over ${ks.knock_red_m} m (Settings → Knock checks).`}>
          {t.suspicious.map((k) => (
            <Item key={k.id} href={`/map?site=${encodeURIComponent(k.site_id)}`} title={short(k.address) || k.site_id}
              sub={<>{k.closer ?? "—"} · {ACTIVITY_LABEL[k.type as keyof typeof ACTIVITY_LABEL] ?? k.type} · {nzShort(k.at)}</>}
              right={<KnockBadge m={k.distance_m} acc={k.gps_accuracy} refTo={k.distance_ref} s={ks} short />} />))}
        </Section>
        <Section id="today-visits" title="Today's visits" n={t.visits_today.length} empty="No visits booked today."
          note="Site visits booked for today (NZ time). Click one to open the lead.">
          {t.visits_today.map((v) => (
            <Item key={v.id} href={`/leads#${v.lead_id}`} title={<>{time(v.scheduled_at)} · {v.name || "Homeowner"}</>}
              sub={<>{short(v.address) || "No address"} · {v.closer ?? "no closer"}{v.phone ? ` · ${v.phone}` : ""}</>}
              right={v.outcome ? <span className="chip soft">{v.outcome}</span> : undefined} />))}
        </Section>
      </div>
    </main>
  );
}
