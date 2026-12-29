/**
 * Campaign builder helpers (pure, unit-tested in tests/campaign.test.ts).
 * A campaign is built from a map/list filter (the current URL or a saved view): the sites that filter shows, minus
 * the ones the admin leaves out, split into territories with the balanced k-means in lib/territory.ts, one closer each.
 * The filter and sort are stored on the campaign (campaigns.filter / campaigns.sort) so every site in it is explainable
 * and closers' routes can follow the sort. Saving is one RPC, create_campaign(), in one transaction.
 */
import { ageCutoff, parseAge, splitMulti, type MapFilters, type MapPoint } from "./points";
import { COLUMN, parseSort, type SortKey } from "./listColumns";
import { splitTerritories } from "./territory";
import { T2_LABEL, type T2Reason } from "./tier2";
import { SOURCE_LABEL, STATUS_LABEL, type Campaign, type GeoJSONPolygon } from "./types";

/** Live = no end date, or it ends today or later (YYYY-MM-DD, NZ date). Same rule as create_campaign(). */
export function isActiveCampaign(c: Pick<Campaign, "end_date">, today: string): boolean {
  return !c.end_date || c.end_date >= today;
}
export const nzToday = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" });

/** campaigns.tier from the filter's tier ("1" | "2" | none). */
export function campaignTier(f: MapFilters): "tier1" | "tier2" | "all" {
  return f.tier === "1" ? "tier1" : f.tier === "2" ? "tier2" : "all";
}

/** Sites already in a territory of another live campaign (create_campaign() asks the admin to move or skip them). */
export function inActiveCampaign(points: MapPoint[], territories: { id: string; campaign_id: string | null }[],
  campaigns: Pick<Campaign, "id" | "end_date">[], today: string): Set<string> {
  const live = new Set(campaigns.filter((c) => isActiveCampaign(c, today)).map((c) => c.id));
  const busyTerr = new Set(territories.filter((t) => t.campaign_id && live.has(t.campaign_id)).map((t) => t.id));
  return new Set(points.filter((p) => p.territory && busyTerr.has(p.territory)).map((p) => p.id));
}

export interface DraftTerritory { name: string; colour: string; polygon: GeoJSONPolygon; site_ids: string[]; closer_id: string | null }

/** Split the campaign's sites into k territories (west to east) and give territory i the i-th closer (then none). */
export function splitCampaign(points: Pick<MapPoint, "id" | "lat" | "lng">[], k: number, prefix: string, closerIds: string[]): DraftTerritory[] {
  if (!points.length || k < 1) return [];
  return splitTerritories(points.map((p) => ({ id: p.id, lat: p.lat, lng: p.lng })), k, prefix)
    .map((t, i) => ({ ...t, polygon: t.polygon as GeoJSONPolygon, closer_id: closerIds[i] ?? null }));
}

/** The campaign sort in words: "Deal score (highest first)". */
export function describeSort(sort: SortKey[] | string | null | undefined): string {
  const s = typeof sort === "string" || sort == null ? parseSort(sort) : sort;
  if (!s.length) return "";
  return s.map((k) => `${COLUMN[k.key].label} ${k.dir === "desc" ? "(highest first)" : "(lowest first)"}`).join(", then ");
}
export const campaignSort = (c: { sort?: string | null }): SortKey[] => parseSort(c.sort);

const YN: Record<string, [string, string]> = {
  fits3: ["Fits 3-bed", "Doesn't fit 3-bed"], fits2: ["Fits 2-bed", "Doesn't fit 2-bed"], crane: ["Crane needed", "No crane"],
  ipa: ["In a priority area", "Not in a priority area"], dnk: ["Do not knock", "OK to knock (do-not-knock sites left out)"], lead: ["Has a lead", "No lead"],
};
const yesish = (v: string) => /^(yes|1|true|y)$/i.test(v);
const money = (v: string) => `$${Number(v).toLocaleString("en-NZ")}`;
function range(label: string, lo?: string, hi?: string, fmt = (v: string) => v): string | null {
  if (lo && hi) return `${label} ${fmt(lo)}–${fmt(hi)}`;
  if (lo) return `${label} at least ${fmt(lo)}`;
  if (hi) return `${label} at most ${fmt(hi)}`;
  return null;
}
/** "6m" -> "6 months", "1d" -> "1 day" */
export function ageText(v: string | undefined): string {
  const a = parseAge(v);
  if (!a) return "";
  const w = a.unit === "m" ? "month" : "day";
  return `${a.n} ${w}${a.n === 1 ? "" : "s"}`;
}

/** The filter in words, one line per rule, for the builder and the campaigns list. */
export function describeFilters(f: MapFilters, names: { closer?: Map<string, string>; territory?: Map<string, string> } = {}): string[] {
  const out: (string | null)[] = [];
  const list = (k: keyof MapFilters, label: string, nameOf: (v: string) => string) =>
    f[k] ? `${label}: ${splitMulti(f[k]).map(nameOf).join(", ")}` : null;
  out.push(f.tier ? `Tier ${f.tier}` : null);
  out.push(f.area ? `Area: ${f.area}` : null);
  out.push(list("suburb", "Suburb", (v) => v));
  out.push(f.street ? `Street: ${f.street}` : null);
  out.push(list("territory", "Territory", (v) => (v === "none" ? "none" : names.territory?.get(v) ?? v)));
  out.push(f.best ? `Best option: ${f.best[0]}-bed` : null);
  for (const k of ["fits3", "fits2", "crane", "ipa", "dnk", "lead"] as const) if (f[k]) out.push(YN[k][yesish(f[k]!) ? 0 : 1]);
  out.push(range("Site m²", f.m2_min, f.m2_max));
  out.push(range("Net $/wk", f.net_min, f.net_max, money));
  out.push(range("Rent $/wk", f.rent_min, f.rent_max, money));
  out.push(range("All-in cost", f.cost_min, f.cost_max, money));
  out.push(list("status", "Status", (v) => STATUS_LABEL[v] ?? v));
  out.push(list("closer", "Closer", (v) => (v === "none" ? "none" : names.closer?.get(v) ?? v)));
  out.push(list("source", "Lead source", (v) => SOURCE_LABEL[v] ?? v));
  out.push(list("tags", "Tags", (v) => v));
  out.push(range("Last activity", f.from, f.to));
  if (f.never && yesish(f.never)) out.push("Never knocked");
  if (f.door_over) out.push(`Last knocked more than ${ageText(f.door_over)} ago${f.door_never && yesish(f.door_never) ? ", or never knocked" : ""}`);
  else if (f.door_never && yesish(f.door_never)) out.push("Never knocked");
  out.push(list("t2", "Why Tier 2", (v) => (v === "unknown" ? "not worked out yet" : T2_LABEL[v as T2Reason] ?? v)));
  if (f.t2_max) out.push(`Fails at most ${f.t2_max} Tier 1 rule${f.t2_max === "1" ? "" : "s"}`);
  return out.filter((x): x is string => Boolean(x));
}

/** The last-knocked cutoff as a date, for the builder's explanation ("before 29 Jun 2026"). */
export function doorCutoffDate(f: MapFilters, now: number): Date | null {
  const c = ageCutoff(f.door_over, now);
  return c == null ? null : new Date(c * 1000);
}

/** create_campaign() payload. */
export interface CampaignInput {
  name: string; tier: string; area: string | null; start_date: string | null; end_date: string | null; target_sales: number;
  filter: MapFilters; sort: string | null; view_id: string | null; overlap: "move" | "skip" | null;
  territories: { name: string; colour: string; polygon: GeoJSONPolygon; closer_id: string | null; site_ids: string[] }[];
}
