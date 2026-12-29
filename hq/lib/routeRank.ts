/**
 * New route stops in a campaign's order (pure, unit-tested; used by lib/routeServer.ts).
 */
import { dealScore } from "./score";
import { siteNumbers } from "./finance";
import { campaignSort, describeSort } from "./campaign";
import type { SortKey } from "./listColumns";
import type { RouteSite } from "./routePlan";
import type { Settings } from "./types";

interface Facts { sites: RouteSite[]; campaigns?: { territory_id: string; campaign_id: string; name: string; sort: string }[] }
type Site = RouteSite & Record<string, unknown>;
/** Sort keys a route can follow (list columns the server can work out from a site row). */
function sortValue(key: string, s: Site, settings: Settings): number | string | null {
  const best = () => { const n = siteNumbers(s as never, settings); return n.best ? n[n.best] : null; };
  switch (key) {
    case "score": return dealScore(s as never, settings).score;
    case "net": case "monthly": return best()?.net ?? null;
    case "surplus": return best()?.surplus ?? null;
    case "rent": return best()?.rent ?? null;
    case "cost": return best()?.allIn ?? null;
    case "m2": return s.site_m2 == null ? null : Number(s.site_m2);
    case "address": return String(s.address ?? "");
    case "suburb": return String(s.suburb ?? "");
    case "tier": return String(s.tier ?? "");
    default: return null;
  }
}
const USABLE = new Set(["score", "net", "monthly", "surplus", "rent", "cost", "m2", "address", "suburb", "tier"]);
/**
 * New stops follow the campaign's sort (migration 19, campaigns.sort) when the closer's territories with a sorted
 * campaign all use the same one; keys the server can't work out (status, closer, dates...) are skipped. Else null:
 * deal score. Values are worked out once per site.
 */
export function campaignRank(f: Facts, settings: Settings): { compare: (a: Site, b: Site) => number; label: string } | null {
  const sorts = [...new Set((f.campaigns ?? []).map((c) => c.sort))];
  if (sorts.length !== 1) return null;
  const keys = campaignSort({ sort: sorts[0] }).filter((k) => USABLE.has(k.key)) as SortKey[];
  if (!keys.length) return null;
  const inCampaign = new Set((f.campaigns ?? []).map((c) => c.territory_id));
  const cache = new Map<string, (number | string | null)[]>();
  const vals = (s: Site) => cache.get(s.site_id) ?? cache.set(s.site_id, keys.map((k) => sortValue(k.key, s, settings))).get(s.site_id)!;
  const name = (f.campaigns ?? [])[0]?.name ?? "campaign";
  return {
    label: `campaign ${name}: ${describeSort(keys).toLowerCase()}`,
    compare: (a, b) => {
      // sites in the campaign's territories first, then by the campaign's keys (blanks last)
      const ia = inCampaign.has(String(a.territory_id)), ib = inCampaign.has(String(b.territory_id));
      if (ia !== ib) return ia ? -1 : 1;
      const va = vals(a), vb = vals(b);
      for (let i = 0; i < keys.length; i++) {
        const x = va[i], y = vb[i];
        if (x === y) continue;
        if (x == null) return 1;
        if (y == null) return -1;
        const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
        if (c) return keys[i].dir === "desc" ? -c : c;
      }
      return 0;
    },
  };
}
