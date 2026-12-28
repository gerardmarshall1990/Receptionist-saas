/**
 * Summary bar figures for the current filter (map and list).
 *   knocked % = sites with any door contact recorded by a closer (site_lead_stats().knocked: any closer activity
 *               other than a flyer drop or an admin note) / sites shown.
 *   leads / visits = totals of the leads and booked site checks on the sites shown; signed = sites with a live deal
 *               or a 'signed' activity.
 *   average / median net = left after running costs per week, over sites that have a best option.
 */
import type { MapPoint, SiteExtra, SiteMetrics } from "./points";

export interface Summary {
  sites: number; t1: number; t2: number; avgNet: number | null; medianNet: number | null;
  knocked: number; knockedPct: number | null; leads: number; visits: number; signed: number;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = Float64Array.from(xs).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function summarise(points: MapPoint[], metrics?: Map<string, SiteMetrics>, extras?: Map<string, SiteExtra>): Summary {
  let t1 = 0, knocked = 0, leads = 0, visits = 0, signed = 0, sum = 0;
  const nets: number[] = [];
  for (const p of points) {
    if (p.tier === 1) t1++;
    const n = metrics?.get(p.id)?.net;
    if (n != null) { nets.push(n); sum += n; }
    const x = extras?.get(p.id);
    if (x) { if (x.knocked) knocked++; leads += x.leads; visits += x.visits; if (x.signed) signed++; }
  }
  return {
    sites: points.length, t1, t2: points.length - t1,
    avgNet: nets.length ? sum / nets.length : null, medianNet: median(nets),
    knocked, knockedPct: points.length ? (100 * knocked) / points.length : null, leads, visits, signed,
  };
}
