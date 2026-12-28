import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OfferSite } from "./templates/common";
import type { SitePlan } from "./plan";
import { nearestNeighbourRoute } from "./route";

export const OFFER_FIELDS = "site_id,address,suburb,site_m2,sa2,tier,lat,lon,territory_id,status,do_not_knock,fits_3bed,fits_2bed,crane_needed_3bed,crane_needed_2bed,rent_3bed_median,rent_2bed_median,rent_3bed_source,rent_2bed_source,rent_3bed_lq,rent_3bed_uq,rent_2bed_lq,rent_2bed_uq,footprint_3bed,footprint_2bed,ipa,ipa_area,watercare_services,assigned_closer,bonds_3bed,bonds_2bed";
export type OfferSiteRow = OfferSite & { lat: number; lon: number; territory_id: string | null; status: string; do_not_knock: boolean };

/** Sites with their plans, in the order given. RLS applies to whichever client is passed. */
export async function loadOfferSites(sb: SupabaseClient, ids: string[], withPlans = true): Promise<OfferSiteRow[]> {
  const out = new Map<string, OfferSiteRow>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const [{ data: sites, error }, plans] = await Promise.all([
      sb.from("sites").select(OFFER_FIELDS).in("site_id", chunk),
      withPlans ? sb.from("site_plans").select("site_id,plan").in("site_id", chunk) : Promise.resolve({ data: [] as { site_id: string; plan: SitePlan }[] }),
    ]);
    if (error) throw new Error(error.message);
    const pm = new Map((plans.data ?? []).map((p: { site_id: string; plan: SitePlan }) => [p.site_id, p.plan]));
    for (const s of (sites ?? []) as OfferSiteRow[]) out.set(s.site_id, { ...s, plan: pm.get(s.site_id) ?? null });
  }
  await addCloserNames(sb, [...out.values()]);
  return ids.map((id) => out.get(id)).filter(Boolean) as OfferSiteRow[];
}

/** "Your local contact": first name of the site's closer (assigned, else the territory's), where visible. */
async function addCloserNames(sb: SupabaseClient, rows: OfferSiteRow[]) {
  const terr = [...new Set(rows.filter((r) => !r.assigned_closer && r.territory_id).map((r) => r.territory_id as string))];
  const tc = new Map<string, string>();
  if (terr.length) for (const t of ((await sb.from("territories").select("id,closer_id").in("id", terr)).data ?? []) as { id: string; closer_id: string | null }[]) if (t.closer_id) tc.set(t.id, t.closer_id);
  const who = (r: OfferSiteRow) => r.assigned_closer ?? (r.territory_id ? tc.get(r.territory_id) : undefined) ?? null;
  const ids = [...new Set(rows.map(who).filter(Boolean) as string[])];
  const names = new Map<string, string>();
  if (ids.length) for (const p of ((await sb.from("profiles").select("id,name,active").in("id", ids)).data ?? []) as { id: string; name: string | null; active: boolean }[]) if (p.active && p.name) names.set(p.id, p.name.trim().split(/\s+/)[0]);
  for (const r of rows) { const id = who(r); r.closer_name = id ? names.get(id) ?? null : null; }
}

/** Fetch sites matching a filter (all pages). */
export async function selectSiteIds(sb: SupabaseClient, f: { territory_id?: string; closer_id?: string; tier?: string; unknocked?: boolean }): Promise<OfferSiteRow[]> {
  const all: OfferSiteRow[] = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from("sites").select(OFFER_FIELDS).order("site_id").range(from, from + 999);
    if (f.territory_id) q = q.eq("territory_id", f.territory_id);
    if (f.tier) q = q.eq("tier", f.tier);
    if (f.unknocked) q = q.in("status", ["new", "flyer_delivered"]).eq("do_not_knock", false);
    if (f.closer_id) {
      const { data: t } = await sb.from("territories").select("id").eq("closer_id", f.closer_id);
      const ids = (t ?? []).map((x: { id: string }) => x.id);
      q = q.or(ids.length ? `assigned_closer.eq.${f.closer_id},territory_id.in.(${ids.join(",")})` : `assigned_closer.eq.${f.closer_id}`);
    }
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    all.push(...((data ?? []) as OfferSiteRow[]));
    if (!data || data.length < 1000) break;
  }
  return all;
}

/** Walking order for a set of sites with no closer location: start at the westernmost site. */
export function walkingOrder<T extends { site_id: string; lat: number; lon: number }>(sites: T[]): T[] {
  if (!sites.length) return [];
  const start = sites.reduce((a, b) => (b.lon < a.lon ? b : a));
  return nearestNeighbourRoute(sites, { lat: start.lat, lon: start.lon }, sites.length);
}

/** Split an ordered list into routes of `size`. */
export function chunkRoutes<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += Math.max(1, size)) out.push(items.slice(i, i + size));
  return out;
}
