/**
 * List view columns, multi-column sorting and CSV export. Pure functions so they are unit-tested
 * (tests/listColumns.test.ts) and shared by the list view and its CSV export.
 */
import { toCsv } from "./csv";
import { nzParts } from "./time";
import { effectiveCloser, type FilterContext, type MapPoint } from "./points";
import { STATUS_LABEL } from "./types";
import { t2Label } from "./tier2";
import { knockFlag, KNOCK_DEFAULTS, OUTCOME_SHORT, type KnockFlag } from "./knock";

export const COL_KEYS = [
  "address", "suburb", "area", "tier", "best", "net", "surplus", "monthly", "rent", "cost", "m2", "crane", "ipa",
  "score", "status", "closer", "territory", "last", "door", "t2", "visit", "visitor", "outcome", "dist",
] as const;
export type ColKey = (typeof COL_KEYS)[number];

export interface ListRow {
  id: string; address: string | null; suburb: string; area: string; tier: 1 | 2; best: string | null;
  net: number | null; surplus: number | null; monthly: number | null; rent: number | null; cost: number | null;
  m2: number; crane: boolean; ipa: boolean; score: number | null; status: string; closer: string | null;
  territory: string | null; last: number | null;
  /** last door contact (epoch s); Why Tier 2 code and number of Tier 1 rules failed */
  door: number | null; t2: string | null; t2fails: number | null;
  /** latest visit by a closer (epoch s), their name, its outcome (activity type), metres from the house or site point
   *  (distRef), GPS accuracy and the knock check flag from the current Settings; null when never visited */
  visit: number | null; visitor: string | null; outcome: string | null; dist: number | null; distRef: string | null;
  acc: number | null; flag: KnockFlag | null;
}

type Val = string | number | boolean | null;
export interface Column {
  key: ColKey; label: string; num?: boolean;
  /** value used for sorting */
  get(r: ListRow): Val;
  /** value written to CSV (plain numbers, no $ or commas) */
  csv(r: ListRow): string | number | null;
}
const round = (v: number | null) => (v == null ? null : Math.round(v));
const yn = (v: boolean) => (v ? "Yes" : "No");
/** NZ "YYYY-MM-DD HH:MM" */
const nzDateTime = (s: number | null) => { if (s == null) return null; const p = nzParts(s * 1000); return `${p.day} ${p.hhmm}`; };
const date = (s: number | null) => (s == null ? null : new Date(s * 1000).toISOString().slice(0, 10));
/** "Coverage over 45% · fails 3" (the count only when more than one rule fails); null when not known */
export function whyTier2Text(r: { t2: string | null; t2fails: number | null }): string | null {
  const l = t2Label(r.t2);
  if (!l) return null;
  return r.t2fails != null && r.t2fails > 1 ? `${l} · fails ${r.t2fails}` : l;
}

/** "Not now"; a plain knock reads "Spoke"; null when never visited */
export const outcomeText = (t: string | null) => (t ? OUTCOME_SHORT[t] ?? t : null);

export const COLUMNS: Column[] = [
  { key: "address", label: "Address", get: (r) => r.address, csv: (r) => r.address },
  { key: "suburb", label: "Suburb", get: (r) => r.suburb, csv: (r) => r.suburb },
  { key: "area", label: "Area", get: (r) => r.area, csv: (r) => r.area },
  { key: "tier", label: "Tier", num: true, get: (r) => r.tier, csv: (r) => `Tier ${r.tier}` },
  { key: "best", label: "Best option", get: (r) => r.best, csv: (r) => (r.best ? `${r.best[0]}-bed` : null) },
  { key: "net", label: "Net $/wk (after running costs)", num: true, get: (r) => r.net, csv: (r) => round(r.net) },
  { key: "surplus", label: "Before running costs $/wk", num: true, get: (r) => r.surplus, csv: (r) => round(r.surplus) },
  { key: "monthly", label: "Monthly net", num: true, get: (r) => r.monthly, csv: (r) => r.monthly },
  { key: "rent", label: "Rent $/wk", num: true, get: (r) => r.rent, csv: (r) => round(r.rent) },
  { key: "cost", label: "All-in cost", num: true, get: (r) => r.cost, csv: (r) => round(r.cost) },
  { key: "m2", label: "Site m²", num: true, get: (r) => r.m2, csv: (r) => round(r.m2) },
  { key: "crane", label: "Crane", get: (r) => r.crane, csv: (r) => yn(r.crane) },
  { key: "ipa", label: "Priority area", get: (r) => r.ipa, csv: (r) => yn(r.ipa) },
  { key: "score", label: "Deal score", num: true, get: (r) => r.score, csv: (r) => r.score },
  { key: "status", label: "Status", get: (r) => STATUS_LABEL[r.status] ?? r.status, csv: (r) => STATUS_LABEL[r.status] ?? r.status },
  { key: "closer", label: "Closer", get: (r) => r.closer, csv: (r) => r.closer },
  { key: "territory", label: "Territory", get: (r) => r.territory, csv: (r) => r.territory },
  { key: "last", label: "Last activity", num: true, get: (r) => r.last, csv: (r) => date(r.last) },
  { key: "door", label: "Last knocked", num: true, get: (r) => r.door, csv: (r) => date(r.door) },
  { key: "t2", label: "Why Tier 2", get: (r) => whyTier2Text(r), csv: (r) => whyTier2Text(r) },
  { key: "visit", label: "Last visited", num: true, get: (r) => r.visit, csv: (r) => nzDateTime(r.visit) },
  { key: "visitor", label: "Visited by", get: (r) => r.visitor, csv: (r) => r.visitor },
  { key: "outcome", label: "Last outcome", get: (r) => outcomeText(r.outcome), csv: (r) => outcomeText(r.outcome) },
  { key: "dist", label: "Distance from house", num: true, get: (r) => r.dist, csv: (r) => round(r.dist) },
];
export const COLUMN = Object.fromEntries(COLUMNS.map((c) => [c.key, c])) as Record<ColKey, Column>;
export const DEFAULT_COLS: ColKey[] = ["address", "suburb", "tier", "best", "net", "monthly", "rent", "cost", "m2", "score", "status", "closer", "last"];
/** default list sort: best net surplus first */
export const DEFAULT_SORT: SortKey[] = [{ key: "net", dir: "desc" }];

const isCol = (k: string): k is ColKey => (COL_KEYS as readonly string[]).includes(k);

/** "address,net,score" -> visible columns (unknown keys dropped; empty = defaults) */
export function parseCols(s: string | null | undefined): ColKey[] {
  const out = (s ?? "").split(",").map((x) => x.trim()).filter(isCol);
  return out.length ? Array.from(new Set(out)) : [...DEFAULT_COLS];
}
export const colsToString = (c: ColKey[]) => c.join(",");

export interface SortKey { key: ColKey; dir: "asc" | "desc" }
/** "net:desc,score:asc" -> sort keys (unknown columns dropped, direction defaults to asc) */
export function parseSort(s: string | null | undefined): SortKey[] {
  const out: SortKey[] = [];
  for (const part of (s ?? "").split(",")) {
    const [k, d] = part.trim().split(":");
    if (k && isCol(k) && !out.some((o) => o.key === k)) out.push({ key: k, dir: d === "desc" ? "desc" : "asc" });
  }
  return out;
}
export const sortToString = (s: SortKey[]) => s.map((k) => `${k.key}:${k.dir}`).join(",");

/**
 * Header click: plain click sorts by that column alone (toggling direction if it already leads);
 * shift-click adds it as the next key (or toggles its direction if it's already a key).
 * New numeric columns start descending (biggest first), text columns ascending.
 */
export function clickSort(cur: SortKey[], key: ColKey, add: boolean): SortKey[] {
  const first: "asc" | "desc" = COLUMN[key].num ? "desc" : "asc";
  const flip = (d: "asc" | "desc") => (d === "asc" ? "desc" : "asc");
  const at = cur.findIndex((k) => k.key === key);
  if (add) {
    if (at < 0) return [...cur, { key, dir: first }];
    return cur.map((k, i) => (i === at ? { key, dir: flip(k.dir) } : k));
  }
  if (at === 0 && cur.length === 1) return [{ key, dir: flip(cur[0].dir) }];
  return [{ key, dir: first }];
}

const collator = new Intl.Collator("en-NZ", { numeric: true, sensitivity: "base" });
function cmp(a: Val, b: Val): number {
  if (typeof a === "string" && typeof b === "string") return collator.compare(a, b);
  return Number(a) - Number(b);
}
/** Multi-column sort; empty values always last whatever the direction. Stable. */
export function sortRows(rows: ListRow[], keys: SortKey[]): ListRow[] {
  if (!keys.length) return rows.slice();
  const cols = keys.map((k) => ({ get: COLUMN[k.key].get, sign: k.dir === "desc" ? -1 : 1 }));
  return rows.slice().sort((x, y) => {
    for (const c of cols) {
      const a = c.get(x), b = c.get(y);
      const an = a == null || a === "", bn = b == null || b === "";
      if (an && bn) continue;
      if (an) return 1;
      if (bn) return -1;
      const d = cmp(a, b);
      if (d) return d * c.sign;
    }
    return 0;
  });
}

export interface RowContext extends FilterContext {
  closerName?: Map<string, string>;
  territoryName?: Map<string, string>;
}
export function buildRows(points: MapPoint[], ctx: RowContext): ListRow[] {
  return points.map((p) => {
    const m = ctx.metrics?.get(p.id);
    const c = effectiveCloser(p, ctx);
    const v = p.visit;
    return {
      id: p.id, address: ctx.addresses?.get(p.id) ?? null, suburb: p.suburb, area: p.area, tier: p.tier,
      best: m?.best ?? null, net: m?.net ?? null, surplus: m?.surplus ?? null, monthly: m?.monthly ?? null,
      rent: m?.rent ?? null, cost: m?.cost ?? null, m2: p.m2, crane: m ? m.crane : p.crane3 || p.crane2, ipa: p.ipa,
      score: m ? m.score : null, status: p.status, closer: c ? ctx.closerName?.get(c) ?? c : null,
      territory: p.territory ? ctx.territoryName?.get(p.territory) ?? null : null, last: p.last,
      door: p.lastDoor, t2: p.t2, t2fails: p.t2fails,
      visit: v?.at ?? null, visitor: v ? (v.closer ? ctx.closerName?.get(v.closer) ?? "Unknown closer" : null) : null,
      outcome: v?.type ?? null, dist: v?.m ?? null, distRef: v?.ref ?? null, acc: v?.acc ?? null,
      flag: v ? knockFlag(v.m, v.acc, ctx.knock ?? KNOCK_DEFAULTS) : null,
    };
  });
}

/** CSV of exactly the visible columns, in order, with their on-screen headers. */
export function rowsToCsv(rows: ListRow[], cols: ColKey[]): string {
  const heads = cols.map((k) => COLUMN[k].label);
  return toCsv(rows.map((r) => Object.fromEntries(cols.map((k) => [COLUMN[k].label, COLUMN[k].csv(r)]))), heads);
}
