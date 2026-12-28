/**
 * Global search: result types (public.search_hq), the links each result opens, the group headers and the
 * keyboard model. Pure, so it is unit-tested (tests/search.test.ts); the UI is components/search/.
 */
import { siteNumbers, type FinanceSettings } from "./finance";
import { houseNumber, shortAddress } from "./address";

export interface SiteHit { site_id: string; address: string; suburb: string; tier: string | null; status: string; lat: number; lon: number; closer: string | null }
export interface GroupSite {
  site_id: string; address: string; suburb: string; tier: string | null; status: string; lat: number; lon: number;
  fits_3bed: boolean | null; fits_2bed: boolean | null; crane_needed_3bed: boolean | null; crane_needed_2bed: boolean | null;
  rent_3bed_median: number | null; rent_2bed_median: number | null; bonds_3bed: number | null; bonds_2bed: number | null;
  ipa: boolean | null; watercare_services: string | null; site_m2: number | null;
  /** deal score and left after running costs ($/wk) as computed in SQL (hq_site_score) */
  score: number | null; net: number | null;
}
export interface StreetGroup { street: string; suburb: string; n: number; t1: number; t2: number; top: GroupSite[] }
export interface SuburbGroup { suburb: string; n: number; t1: number; t2: number; top: GroupSite[] }
export interface LeadHit { id: string; name: string | null; phone: string | null; status: string; source: string; site_id: string | null; created_at: string; address: string | null; suburb: string | null; closer: string | null }
export interface ScannedHit {
  site_id: string; address: string; suburb: string | null; area: string | null; status: string; tier: string | null;
  lead_type: string | null; reason_codes: string | null; reasons: string | null; zone: string | null; site_m2: number | null;
  lat: number | null; lon: number | null; fits_3bed: boolean | null; fits_2bed: boolean | null;
  /** already in `sites` (perhaps in another closer's area) */
  listed: boolean;
}
export interface SearchResult { sites: SiteHit[]; streets: StreetGroup[]; suburbs: SuburbGroup[]; leads: LeadHit[]; scanned: ScannedHit[]; ms: number }
export const EMPTY: SearchResult = { sites: [], streets: [], suburbs: [], leads: [], scanned: [], ms: 0 };

export const MIN_CHARS = 2;
export const DEBOUNCE_MS = 120;
export const RECENT_MAX = 10;

export type Mode = "admin" | "closer";

const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();

/** Where each result goes (URL contract shared with the map/list and closer app). */
export const links = {
  site: (mode: Mode, id: string) => (mode === "admin" ? `/map?${qs({ site: id })}` : `/closer?${qs({ site: id })}`),
  lead: (mode: Mode, id: string) => (mode === "admin" ? `/leads#${encodeURIComponent(id)}` : `/closer/leads#${encodeURIComponent(id)}`),
  streetList: (street: string, suburb: string) => `/map?${qs({ view: "list", street, suburb, sort: "net:desc" })}`,
  streetMap: (street: string, suburb: string) => `/map?${qs({ street, suburb })}`,
  suburbList: (suburb: string) => `/map?${qs({ view: "list", suburb, sort: "net:desc" })}`,
  suburbMap: (suburb: string) => `/map?${qs({ suburb })}`,
};

const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-NZ")} ${n === 1 ? one : many}`;

/** "Gardner Avenue, New Lynn: 7 sites (5 Tier 1, 2 Tier 2)" */
export function streetHeader(g: Pick<StreetGroup, "street" | "suburb" | "n" | "t1" | "t2">): string {
  return `${g.street}, ${g.suburb}: ${plural(g.n, "site")} (${g.t1.toLocaleString("en-NZ")} Tier 1, ${g.t2.toLocaleString("en-NZ")} Tier 2)`;
}
/** "Henderson: 317 Tier 1, 653 Tier 2" */
export function suburbHeader(g: Pick<SuburbGroup, "suburb" | "t1" | "t2">): string {
  return `${g.suburb}: ${g.t1.toLocaleString("en-NZ")} Tier 1, ${g.t2.toLocaleString("en-NZ")} Tier 2`;
}

/** Left after running costs ($/wk, best option) from live Settings, as the map shows it; SQL figure as a fallback. */
export function groupNet(s: GroupSite, settings: FinanceSettings | null): number | null {
  if (!settings) return s.net;
  const n = siteNumbers(s, settings);
  return n.best ? n[n.best].net : null;
}

export const tierLabel = (t: string | null | undefined) => (t === "tier1" ? "Tier 1" : t === "tier2" ? "Tier 2" : null);
export const siteLabel = (s: { address: string; suburb: string | null }) => `${shortAddress(s.address, s.suburb)}${s.suburb ? ", " + s.suburb : ""}`;
export const houseNo = (s: { address: string }) => houseNumber(s.address) || shortAddress(s.address);

// --- keyboard ------------------------------------------------------------------------------------------------

/** Arrow keys move through the options and wrap; -1 = nothing highlighted (the input itself). */
export function moveActive(active: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  if (active < 0) return delta > 0 ? 0 : count - 1;
  return (((active + delta) % count) + count) % count;
}

/** Should "/" open search here? Not while typing in a field (or with a modifier). */
export function slashOpensSearch(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean },
  target: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return false;
  const tag = (target?.tagName ?? "").toUpperCase();
  return !(tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable);
}

export type KeyAction = { type: "move"; to: number } | { type: "pick"; index: number } | { type: "close" } | { type: "none" };

/** What a key does in the open dropdown. */
export function keyAction(key: string, active: number, count: number): KeyAction {
  if (key === "ArrowDown") return { type: "move", to: moveActive(active, 1, count) };
  if (key === "ArrowUp") return { type: "move", to: moveActive(active, -1, count) };
  if (key === "Enter") return { type: "pick", index: active >= 0 ? active : count > 0 ? 0 : -1 };
  if (key === "Escape") return { type: "close" };
  return { type: "none" };
}

/** Recent searches (newest first, unique by text, at most RECENT_MAX): the same rule search_remember() applies. */
export interface Recent { q: string; label: string | null; href: string | null; created_at?: string }
export function addRecent(list: Recent[], r: Recent): Recent[] {
  return [r, ...list.filter((x) => x.q !== r.q)].slice(0, RECENT_MAX);
}
