import Link from "next/link";
import { requireAdmin } from "@/lib/session";
import { describeFilters, describeSort, isActiveCampaign, nzToday } from "@/lib/campaign";
import type { Campaign, CampaignSource, Profile, Territory } from "@/lib/types";

export const metadata = { title: "Campaigns" };

interface Progress { territory_id: string; sites: number; flyered: number; knocked: number; leads: number; visits: number; signed: number }
const day = (d: string | null) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" }) : null);
const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ created?: string }> }) {
  const { created } = await searchParams;
  const { supabase } = await requireAdmin();
  const [{ data: camps }, { data: ts }, { data: prog }, { data: people }] = await Promise.all([
    supabase.from("campaigns").select("*").order("created_at", { ascending: false }),
    supabase.from("territories").select("id, name, closer_id, campaign_id"),
    supabase.rpc("territory_progress", { p_campaign: null }),
    supabase.from("profiles").select("id, name, email"),
  ]);
  const campaigns = (camps ?? []) as (Campaign & Partial<CampaignSource>)[];
  const terrs = (ts ?? []) as Pick<Territory, "id" | "name" | "closer_id" | "campaign_id">[];
  const progress = new Map(((prog ?? []) as Progress[]).map((p) => [p.territory_id, p]));
  const nameOf = new Map(((people ?? []) as Pick<Profile, "id" | "name" | "email">[]).map((p) => [p.id, p.name || p.email || "—"]));
  const terrName = new Map(terrs.map((t) => [t.id, t.name]));
  const today = nzToday();
  const live = campaigns.filter((c) => isActiveCampaign(c, today)).length;

  return (
    <main className="main">
      <div className="pagehead">
        <div><div className="eyebrow">{live} live · {campaigns.length} in all</div><h1>Campaigns</h1></div>
        <Link className="btn primary" href="/map?view=list">New campaign from a filter</Link>
      </div>
      <p className="small muted" style={{ margin: "-12px 0 18px", maxWidth: 760 }}>
        Filter the map or list (or open a saved view), then press <b>Create campaign</b>: the sites are split into territories and each gets a closer.
        The filter and visit order are kept on the campaign so you can always see why a site is in it.
      </p>
      <div className="card" style={{ overflowX: "auto" }}>
        <table className="data">
          <thead><tr><th>Campaign</th><th>Dates</th><th className="r">Sites</th><th className="r">Territories</th><th>Closers</th><th style={{ minWidth: 170 }}>Progress</th><th className="r">Signed / target</th></tr></thead>
          <tbody>
            {campaigns.length === 0 && <tr><td colSpan={7} className="empty">No campaigns yet.</td></tr>}
            {campaigns.map((c) => {
              const mine = terrs.filter((t) => t.campaign_id === c.id);
              const p = mine.map((t) => progress.get(t.id)).filter((x): x is Progress => Boolean(x));
              const sum = (k: keyof Omit<Progress, "territory_id">) => p.reduce((a, x) => a + Number(x[k] || 0), 0);
              const sites = sum("sites"), knocked = sum("knocked"), leads = sum("leads"), signed = sum("signed");
              const closers = Array.from(new Set(mine.map((t) => t.closer_id).filter((x): x is string => Boolean(x)))).map((id) => nameOf.get(id) ?? "—");
              const unassigned = mine.filter((t) => !t.closer_id).length;
              const rules = describeFilters((c.filter ?? {}) as Record<string, string>, { closer: nameOf, territory: terrName });
              const order = describeSort(c.sort ?? null);
              const on = isActiveCampaign(c, today);
              return (
                <tr key={c.id} style={{ background: c.id === created ? "var(--green-soft)" : undefined }}>
                  <td style={{ maxWidth: 360 }}>
                    <b>{c.name}</b> {on ? <span className="chip soft">Live</span> : <span className="chip">Ended</span>}
                    {(rules.length > 0 || order || c.view_name) && (
                      <div className="small muted" style={{ marginTop: 4 }}>
                        {c.view_name && <>From view “{c.view_name}”. </>}
                        {rules.length ? rules.join(" · ") : "Every site"}{order && <>. Order: {order}</>}{c.overlap === "skip" ? ". Sites already in another campaign skipped" : c.overlap === "move" ? ". Sites in another campaign moved in" : ""}
                      </div>)}
                  </td>
                  <td className="small" style={{ whiteSpace: "nowrap" }}>{day(c.start_date) ?? "—"} – {day(c.end_date) ?? "no end"}</td>
                  <td className="r num">{sites.toLocaleString()}</td>
                  <td className="r num">{mine.length}</td>
                  <td className="small">{closers.join(", ") || <span className="muted">—</span>}{unassigned > 0 && <div style={{ color: "var(--coral-dark)", fontWeight: 700 }}>{unassigned} unassigned</div>}</td>
                  <td>
                    <div className="progress" title={`${knocked.toLocaleString()} of ${sites.toLocaleString()} sites knocked`}><div style={{ width: `${pct(knocked, sites)}%` }} /></div>
                    <div className="small muted" style={{ marginTop: 4 }}>{pct(knocked, sites)}% knocked · {leads} leads</div>
                  </td>
                  <td className="r num">{signed} / {c.target_sales || "—"}</td>
                </tr>);
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted" style={{ marginTop: 12 }}>Knocked = sites with any door outcome recorded (not a flyer drop or an admin note). Edit territory shapes and closers on <Link href="/territories">Territories</Link>.</p>
    </main>
  );
}
