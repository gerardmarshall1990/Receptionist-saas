import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toCsv } from "./csv";
import { knockFlag, knockSettings } from "./knock";

export const EXPORT_KINDS = ["sites", "activities", "leads", "visits", "deals", "commissions"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

async function pages<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}
const flat = (r: Record<string, unknown>) => {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (v && typeof v === "object" && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) o[`${k}_${k2}`] = v2;
    else o[k] = v;
  }
  return o;
};
const endOfDay = (d: string) => new Date(Date.parse(d) + 86400000).toISOString();

/** Build a CSV export. `p` holds the same filter keys as the map URL (sites) or from/to/closer/territory (activities). */
export async function buildCsv(sb: SupabaseClient, kind: ExportKind, p: URLSearchParams): Promise<{ name: string; csv: string; rows: number }> {
  const day = new Date().toISOString().slice(0, 10);
  let rows: Record<string, unknown>[] = [];
  if (kind === "sites") {
    const ids = p.get("ids")?.split(",").filter(Boolean);
    let closerTerrs: string[] = [];
    const closer = p.get("closer");
    if (closer && closer !== "none") closerTerrs = ((await sb.from("territories").select("id").eq("closer_id", closer)).data ?? []).map((t: { id: string }) => t.id);
    rows = await pages((a, b) => {
      let q = sb.from("sites").select("*, territories(name), profiles!sites_assigned_closer_fkey(name)").order("tier").order("rank").range(a, b);
      if (ids?.length) q = q.in("site_id", ids.slice(0, 1000));
      const tier = p.get("tier"); if (tier) q = q.eq("tier", tier);
      const area = p.get("area"); if (area) q = q.eq("area", area);
      const suburb = p.get("suburb"); if (suburb) q = q.ilike("suburb", suburb);
      const terr = p.get("territory"); if (terr) q = terr === "none" ? q.is("territory_id", null) : q.eq("territory_id", terr);
      if (closer) q = closer === "none" ? q.is("assigned_closer", null)
        : q.or(closerTerrs.length ? `assigned_closer.eq.${closer},territory_id.in.(${closerTerrs.join(",")})` : `assigned_closer.eq.${closer}`);
      const status = p.get("status"); if (status) q = q.eq("status", status);
      const fits3 = p.get("fits3"); if (fits3) q = q.eq("fits_3bed", fits3 === "yes");
      const crane = p.get("crane"); if (crane) q = crane === "yes" ? q.or("crane_needed_3bed.eq.true,crane_needed_2bed.eq.true") : q.not("crane_needed_3bed", "is", true).not("crane_needed_2bed", "is", true);
      const lead = p.get("lead"); if (lead) q = q.eq("has_lead", lead === "yes");
      const from = p.get("from"); if (from) q = q.gte("last_activity_at", from);
      const to = p.get("to"); if (to) q = q.lt("last_activity_at", endOfDay(to));
      return q;
    });
    rows = rows.map((r) => { const { territories, profiles, ...rest } = r as Record<string, unknown> & { territories: { name: string } | null; profiles: { name: string } | null }; return { ...rest, territory: territories?.name ?? "", assigned_closer_name: profiles?.name ?? "" }; });
  } else if (kind === "activities") {
    let siteIds: string[] | null = null;
    const terr = p.get("territory");
    if (terr) siteIds = (await pages<{ site_id: string }>((a, b) => sb.from("sites").select("site_id").eq("territory_id", terr).range(a, b))).map((s) => s.site_id);
    rows = (await pages((a, b) => {
      let q = sb.from("activities").select("id, created_at, recorded_at, type, note, lat, lng, gps_accuracy, distance_m, distance_ref, site_id, sites(address, suburb), profiles(name)").order("created_at").range(a, b);
      const from = p.get("from"); if (from) q = q.gte("created_at", from);
      const to = p.get("to"); if (to) q = q.lt("created_at", endOfDay(to));
      const closer = p.get("closer"); if (closer) q = q.eq("closer_id", closer);
      if (siteIds) q = q.in("site_id", siteIds.length ? siteIds.slice(0, 5000) : ["-"]);
      return q;
    })).map(flat);
    // knock check flag from the current Settings (lib/knock.ts), next to the stored distance and accuracy
    const ks = knockSettings((await sb.from("settings").select("knock_amber_m,knock_red_m,knock_max_accuracy_m").eq("id", 1).maybeSingle()).data);
    rows = rows.map((r) => ({ ...r, knock_check: r.type === "admin_note" || !r.profiles_name ? null : knockFlag(r.distance_m as number | null, r.gps_accuracy as number | null, ks) }));
  } else if (kind === "leads") {
    rows = (await pages((a, b) => {
      let q = sb.from("leads").select("*, sites(address, suburb, territory_id), profiles(name)").order("created_at").range(a, b);
      const st = p.get("status"); if (st) q = q.eq("status", st);
      const c = p.get("closer"); if (c) q = q.eq("assigned_closer", c);
      return q;
    })).map(flat);
  } else if (kind === "visits") {
    rows = (await pages((a, b) => sb.from("visits").select("*, leads(name, phone, site_id, sites(address)), profiles(name)").order("scheduled_at").range(a, b)))
      .map((r) => { const l = (r as { leads?: { name?: string; phone?: string; site_id?: string; sites?: { address?: string } } }).leads; const { leads: _l, ...rest } = r as Record<string, unknown>; void _l; return flat({ ...rest, lead_name: l?.name, lead_phone: l?.phone, site_id: l?.site_id, address: l?.sites?.address }); });
  } else if (kind === "deals") {
    rows = (await pages((a, b) => sb.from("deals").select("*, sites(address, suburb), profiles(name)").order("created_at").range(a, b))).map(flat);
  } else if (kind === "commissions") {
    const { data, error } = await sb.rpc("commissions");
    if (error) throw new Error(error.message);
    rows = data ?? [];
  }
  return { name: `${kind}-${day}.csv`, csv: toCsv(rows.length ? rows : [{ note: "no rows" }]), rows: rows.length };
}
