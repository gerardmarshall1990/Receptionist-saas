/**
 * Map/list data: the compact map_points() payload, per-site numbers (finance + deal score), the extra
 * per-site facts from site_lead_stats() / site_addresses(), and the filters that drive both the map and the list.
 * Every filter lives in the URL (see FILTER_KEYS); the same applyFilters() feeds the map, the list, the summary
 * bar and CSV export.
 */
import { monthly, siteNumbers, type FinanceSettings, type Product } from "./finance";
import { dealScore, type DealScore, type ScoreSettings } from "./score";
import { streetOf } from "./address";
import { nzMidnight } from "./time";
import { knockFlag, KNOCK_DEFAULTS, parseVisit, type KnockSettings, type Visit } from "./knock";

/** Compact map points from the map_points() RPC. */
export interface MapPoint {
  id: string; lat: number; lng: number; tier: 1 | 2; status: string; territory: string | null; closer: string | null;
  area: string; suburb: string; fits3: boolean; crane3: boolean; crane2: boolean; hasLead: boolean; dnk: boolean;
  last: number | null; m2: number; rent3: number | null; rent2: number | null; fits2: boolean; ipa: boolean; services: string; bonds3: number | null; bonds2: number | null; tags: string[];
  /** Why Tier 2: first Tier 1 rule failed (lib/tier2.ts code) and how many fail; null for Tier 1 or not worked out yet */
  t2: string | null; t2fails: number | null;
  /** last door contact by a closer (epoch s): any outcome but a flyer drop, admin note or override; null = never knocked */
  lastDoor: number | null;
  /** latest visit by a closer (outcome, when, who, metres to the house or site point, GPS accuracy); null = never visited */
  visit: Visit | null;
}

export function parsePoints(raw: unknown[][]): MapPoint[] {
  return raw.map((p) => ({
    id: p[0] as string, lat: p[1] as number, lng: p[2] as number, tier: p[3] as 1 | 2, status: p[4] as string,
    territory: (p[5] as string) ?? null, closer: (p[6] as string) ?? null, area: p[7] as string, suburb: p[8] as string,
    fits3: Boolean(p[9]), crane3: Boolean(p[10]), crane2: Boolean(p[11]), hasLead: Boolean(p[12]), dnk: Boolean(p[13]),
    last: p[14] == null ? null : Number(p[14]), m2: Number(p[15]), rent3: p[16] == null ? null : Number(p[16]),
    rent2: p[17] == null ? null : Number(p[17]), fits2: p[18] == null ? true : Boolean(p[18]), ipa: Boolean(p[19]), services: (p[20] as string) ?? "both", bonds3: p[21] == null ? null : Number(p[21]), bonds2: p[22] == null ? null : Number(p[22]), tags: (p[23] as string[]) ?? [],
    t2: (p[24] as string) ?? null, t2fails: p[25] == null ? null : Number(p[25]), lastDoor: p[26] == null ? null : Number(p[26]),
    visit: parseVisit(p[27]),
  }));
}

// ---- per-site numbers -----------------------------------------------------------------------------------

/** The numbers the list, filters and summary use: the best option's figures (weekly unless noted). */
export interface SiteMetrics {
  best: Product | null;
  net: number | null;      // left after running costs
  surplus: number | null;  // left after repayments, before running costs
  monthly: number | null;  // net x 52 / 12, rounded to $10
  rent: number | null;
  cost: number | null;     // all-in cost
  crane: boolean;          // the best option needs a crane (no best option: either does)
  score: number;
  parts: DealScore["parts"];
}

/** Finance + deal score for every point, from the live Settings. Call once per (points, settings) and memoise. */
export function computeMetrics(points: MapPoint[], settings: FinanceSettings & ScoreSettings): Map<string, SiteMetrics> {
  const out = new Map<string, SiteMetrics>();
  for (const p of points) {
    const site = {
      fits_3bed: p.fits3, fits_2bed: p.fits2, crane_needed_3bed: p.crane3, crane_needed_2bed: p.crane2,
      rent_3bed_median: p.rent3, rent_2bed_median: p.rent2, ipa: p.ipa, watercare_services: p.services,
      site_m2: p.m2, bonds_3bed: p.bonds3, bonds_2bed: p.bonds2,
    };
    const n = siteNumbers(site, settings);
    const d = dealScore(site, settings, n);
    const k: Product | null = n.best ?? (p.fits3 ? "3bed" : p.fits2 ? "2bed" : null);
    const v = k ? n[k] : null;
    out.set(p.id, {
      best: n.best,
      net: n.best ? v!.net : null,
      surplus: n.best ? v!.surplus : null,
      monthly: n.best && v!.net != null ? monthly(v!.net) : null,
      rent: v?.rent ?? null,
      cost: v ? v.allIn : null,
      crane: v ? v.crane : p.crane3 || p.crane2,
      score: d.score,
      parts: d.parts,
    });
  }
  return out;
}

// ---- extra per-site facts -------------------------------------------------------------------------------

export interface SiteExtra { sources: string[]; leads: number; visits: number; signed: boolean; knocked: boolean }

/** site_lead_stats(): [site_id, sources[], leads, visits, signed, knocked] for sites that have any. */
export function parseExtras(raw: unknown[][]): Map<string, SiteExtra> {
  return new Map(raw.map((r) => [r[0] as string, {
    sources: (r[1] as string[]) ?? [], leads: Number(r[2]) || 0, visits: Number(r[3]) || 0, signed: Boolean(r[4]), knocked: Boolean(r[5]),
  }]));
}
/** site_addresses(): [site_id, short address]. */
export function parseAddresses(raw: unknown[][]): Map<string, string> {
  return new Map(raw.map((r) => [r[0] as string, String(r[1] ?? "")]));
}

// ---- filters --------------------------------------------------------------------------------------------

export interface MapFilters {
  area?: string; suburb?: string; street?: string; tier?: string; best?: string; fits3?: string; fits2?: string;
  crane?: string; ipa?: string; net_min?: string; net_max?: string; m2_min?: string; m2_max?: string;
  rent_min?: string; rent_max?: string; cost_min?: string; cost_max?: string; status?: string; closer?: string;
  territory?: string; source?: string; from?: string; to?: string; never?: string; dnk?: string; tags?: string;
  /** older links: has a lead yes|no */
  lead?: string;
  /** Why Tier 2 reasons (lib/tier2.ts codes, or "unknown" = Tier 2 not worked out yet), comma-separated */
  t2?: string;
  /** fails at most this many Tier 1 rules */
  t2_max?: string;
  /** last knocked more than this long ago: "<n>d" days or "<n>m" months */
  door_over?: string;
  /** "1": with door_over, also never-knocked sites; alone, only never-knocked sites (by last door contact) */
  door_never?: string;
  /** latest visit: who (closer ids, "none" = never visited), outcome (activity types, "none"), knock check flag
   *  (ok | amber | red | no_gps), metres from the house / site point, and when (YYYY-MM-DD) */
  visitor?: string; outcome?: string; knock?: string; dist_min?: string; dist_max?: string; visit_from?: string; visit_to?: string;
}
/** URL keys, in display order. Multi-value keys are comma-separated. */
export const FILTER_KEYS: (keyof MapFilters)[] = [
  "area", "suburb", "street", "tier", "best", "fits3", "fits2", "crane", "ipa", "net_min", "net_max", "m2_min", "m2_max",
  "rent_min", "rent_max", "cost_min", "cost_max", "status", "closer", "territory", "source", "from", "to", "never", "dnk", "tags", "lead",
  "t2", "t2_max", "door_over", "door_never",
  "visitor", "outcome", "knock", "dist_min", "dist_max", "visit_from", "visit_to",
];
export const MULTI_KEYS = new Set<keyof MapFilters>(["suburb", "status", "closer", "territory", "source", "tags", "t2", "visitor", "outcome", "knock"]);

/** Filters from the query string (unknown keys ignored, empty values dropped, old "tier1" tier values normalised). */
export function parseFilters(sp: URLSearchParams | Record<string, string | undefined>): MapFilters {
  const get = (k: string) => (sp instanceof URLSearchParams ? sp.get(k) : sp[k]) ?? undefined;
  const f: MapFilters = {};
  for (const k of FILTER_KEYS) {
    let v = get(k)?.trim();
    if (!v) continue;
    if (k === "tier") v = v.replace(/^tier/i, "");
    if (k === "door_over") v = parseAge(v) ? v.toLowerCase().replace(/\s+/g, "") : "";
    if (MULTI_KEYS.has(k)) v = splitMulti(v).join(",");
    if (v) f[k] = v;
  }
  return f;
}
/** Filters back to query params, in FILTER_KEYS order. */
export function filtersToParams(f: MapFilters, into = new URLSearchParams()): URLSearchParams {
  for (const k of FILTER_KEYS) if (f[k]) into.set(k, f[k] as string);
  return into;
}
export function splitMulti(v: string | undefined): string[] {
  return v ? v.split(",").map((s) => s.trim()).filter(Boolean) : [];
}
/** Number of active filters (a min/max pair counts once). */
export function activeFilterCount(f: MapFilters): number {
  const seen = new Set<string>();
  for (const k of FILTER_KEYS) if (f[k]) seen.add(k.startsWith("door_") ? "door" : k.replace(/_(min|max)$/, ""));
  if (f.from || f.to) { seen.delete("from"); seen.delete("to"); seen.add("dates"); }
  if (f.visit_from || f.visit_to) { seen.delete("visit_from"); seen.delete("visit_to"); seen.add("visit_dates"); }
  return seen.size;
}

/** "6m" -> { n: 6, unit: "m" } (months), "90d" -> days; anything else null */
export function parseAge(v: string | undefined): { n: number; unit: "d" | "m" } | null {
  const m = /^\s*(\d{1,4})\s*([dm])\s*$/i.exec(v ?? "");
  return m ? { n: Number(m[1]), unit: m[2].toLowerCase() as "d" | "m" } : null;
}
/** The moment (epoch s) that "more than <age> ago" is measured from: n calendar months or n days before `now` (ms). */
export function ageCutoff(v: string | undefined, now: number): number | null {
  const a = parseAge(v);
  if (!a) return null;
  const d = new Date(now);
  if (a.unit === "m") d.setMonth(d.getMonth() - a.n); else d.setDate(d.getDate() - a.n);
  return Math.floor(d.getTime() / 1000);
}

const yes = (v: string) => /^(yes|1|true|y)$/i.test(v);
const numOr = (v: string | undefined) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

export interface FilterContext {
  metrics?: Map<string, SiteMetrics>;
  extras?: Map<string, SiteExtra>;
  addresses?: Map<string, string>;
  /** territory id -> its closer, so the closer filter matches the effective closer (direct or via territory) */
  territoryCloser?: Map<string, string | null>;
  /** "now" in ms for the last-knocked filter (tests); default Date.now() */
  now?: number;
  /** knock check thresholds (Settings) for the knock filter; default 75 / 300 / 100 */
  knock?: KnockSettings;
}
/** The site's closer: assigned directly, else its territory's closer. */
export function effectiveCloser(p: MapPoint, ctx: FilterContext = {}): string | null {
  return p.closer ?? (p.territory ? ctx.territoryCloser?.get(p.territory) ?? null : null);
}

/** Does the filter need the site addresses (street)? The caller loads them first. */
export const needsAddresses = (f: MapFilters) => Boolean(f.street);

export function applyFilters(points: MapPoint[], f: MapFilters, ctx: FilterContext = {}): MapPoint[] {
  const from = f.from ? Date.parse(f.from) / 1000 : null;
  const to = f.to ? Date.parse(f.to) / 1000 + 86400 : null;
  const lc = (a: string[]) => new Set(a.map((s) => s.toLowerCase()));
  const suburbs = f.suburb ? lc(splitMulti(f.suburb)) : null;
  const statuses = f.status ? new Set(splitMulti(f.status)) : null;
  const closers = f.closer ? new Set(splitMulti(f.closer)) : null;
  const terrs = f.territory ? new Set(splitMulti(f.territory)) : null;
  const sources = f.source ? new Set(splitMulti(f.source)) : null;
  const tags = f.tags ? lc(splitMulti(f.tags)) : null;
  const street = f.street?.trim().toLowerCase() || null;
  const tier = f.tier?.replace(/^tier/i, "");
  const ranges = ([["net", "net"], ["rent", "rent"], ["cost", "cost"]] as const)
    .map(([k, m]) => ({ m, lo: numOr(f[`${k}_min`]), hi: numOr(f[`${k}_max`]) }))
    .filter((r) => r.lo != null || r.hi != null);
  const m2lo = numOr(f.m2_min), m2hi = numOr(f.m2_max);
  const t2s = f.t2 ? new Set(splitMulti(f.t2)) : null;
  const t2max = numOr(f.t2_max);
  const doorCut = ageCutoff(f.door_over, ctx.now ?? Date.now());
  const doorNever = Boolean(f.door_never && yes(f.door_never));
  const visitors = f.visitor ? new Set(splitMulti(f.visitor)) : null;
  const outcomes = f.outcome ? new Set(splitMulti(f.outcome)) : null;
  const flags = f.knock ? new Set(splitMulti(f.knock)) : null;
  const dlo = numOr(f.dist_min), dhi = numOr(f.dist_max);
  // NZ calendar days (the status line shows NZ time)
  const vfrom = f.visit_from ? nzMidnight(f.visit_from).getTime() / 1000 : null;
  const vto = f.visit_to ? nzMidnight(f.visit_to).getTime() / 1000 + 86400 : null;
  const ks = ctx.knock ?? KNOCK_DEFAULTS;
  const needMetrics = ranges.length > 0 || f.best || f.crane;
  return points.filter((p) => {
    if (tier && String(p.tier) !== tier) return false;
    if (f.area && p.area !== f.area) return false;
    if (suburbs && !suburbs.has(p.suburb?.toLowerCase())) return false;
    if (street) {
      const a = ctx.addresses?.get(p.id);
      if (!a || streetOf(a, p.suburb).toLowerCase() !== street) return false;
    }
    if (terrs && !terrs.has(p.territory ?? "none")) return false;
    if (closers && !closers.has(effectiveCloser(p, ctx) ?? "none")) return false;
    if (statuses && !statuses.has(p.status)) return false;
    if (f.fits3 && p.fits3 !== yes(f.fits3)) return false;
    if (f.fits2 && p.fits2 !== yes(f.fits2)) return false;
    if (f.ipa && p.ipa !== yes(f.ipa)) return false;
    if (f.dnk && p.dnk !== yes(f.dnk)) return false;
    if (f.lead && p.hasLead !== yes(f.lead)) return false;
    if (m2lo != null && p.m2 < m2lo) return false;
    if (m2hi != null && p.m2 > m2hi) return false;
    if (from != null && (p.last == null || p.last < from)) return false;
    if (to != null && (p.last == null || p.last >= to)) return false;
    if (tags && !p.tags.some((t) => tags.has(t.toLowerCase()))) return false;
    if (t2s && !(p.t2 ? t2s.has(p.t2) : p.tier === 2 && t2s.has("unknown"))) return false;
    if (t2max != null && (p.tier !== 2 || p.t2fails == null || p.t2fails > t2max)) return false;
    if (doorCut != null) {
      if (p.lastDoor == null ? !doorNever : p.lastDoor >= doorCut) return false;
    } else if (doorNever && p.lastDoor != null) return false;
    if (visitors || outcomes || flags || dlo != null || dhi != null || vfrom != null || vto != null) {
      const v = p.visit;
      if (visitors && !visitors.has(v?.closer ?? "none")) return false;
      if (outcomes && !outcomes.has(v?.type ?? "none")) return false;
      if (flags && (!v || !flags.has(knockFlag(v.m, v.acc, ks)))) return false;
      if (dlo != null && (v?.m == null || v.m < dlo)) return false;
      if (dhi != null && (v?.m == null || v.m > dhi)) return false;
      if (vfrom != null && (!v || v.at < vfrom)) return false;
      if (vto != null && (!v || v.at >= vto)) return false;
    }
    if (sources || f.never) {
      const x = ctx.extras?.get(p.id);
      if (sources && !x?.sources.some((s) => sources.has(s))) return false;
      if (f.never && yes(f.never) && x?.knocked) return false;
    }
    if (needMetrics) {
      const m = ctx.metrics?.get(p.id);
      if (f.crane && (m ? m.crane : p.crane3 || p.crane2) !== yes(f.crane)) return false;
      if (f.best && m?.best !== f.best) return false;
      for (const r of ranges) {
        const v = m?.[r.m];
        if (v == null) return false;
        if (r.lo != null && v < r.lo) return false;
        if (r.hi != null && v > r.hi) return false;
      }
    }
    return true;
  });
}
