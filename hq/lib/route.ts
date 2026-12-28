/** Walking order: greedy nearest-neighbour from the closer's position (haversine metres). */
export interface Stop { site_id: string; lat: number; lon: number }

export function metres(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function nearestNeighbourRoute<T extends Stop>(sites: T[], start: { lat: number; lon: number } | null, limit: number): T[] {
  const left = [...sites];
  if (!left.length) return [];
  let cur = start ?? { lat: left[0].lat, lon: left[0].lon };
  const out: T[] = [];
  while (left.length && out.length < limit) {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < left.length; i++) {
      const d = metres(cur.lat, cur.lon, left[i].lat, left[i].lon);
      if (d < bd) { bd = d; bi = i; }
    }
    const [next] = left.splice(bi, 1);
    out.push(next);
    cur = next;
  }
  return out;
}

export function routeLength(stops: Stop[], start?: { lat: number; lon: number } | null): number {
  let d = 0, cur = start ?? stops[0];
  for (const s of stops) { if (cur) d += metres(cur.lat, cur.lon, s.lat, s.lon); cur = s; }
  return d;
}

/**
 * Day route with deal score as the default: take the `limit` best deals (deal score, nearer first on a tie),
 * then walk them in nearest-neighbour order from the closer's position. Without a score it's the plain
 * nearest-neighbour route.
 */
export function dealRoute<T extends Stop>(sites: T[], start: { lat: number; lon: number } | null, limit: number,
  scoreOf?: (s: T) => number): T[] {
  if (!scoreOf) return nearestNeighbourRoute(sites, start, limit);
  const at = start ?? (sites[0] ? { lat: sites[0].lat, lon: sites[0].lon } : null);
  const ranked = sites.map((s) => ({ s, score: scoreOf(s), d: at ? metres(at.lat, at.lon, s.lat, s.lon) : 0 }))
    .sort((a, b) => b.score - a.score || a.d - b.d)
    .slice(0, Math.max(0, limit))
    .map((x) => x.s);
  return nearestNeighbourRoute(ranked, start, limit);
}

/** Closer list sort modes. */
export type CloserSort = "blend" | "nearest" | "score";
export const CLOSER_SORT_LABEL: Record<CloserSort, string> = { blend: "Nearest good deals", nearest: "Nearest", score: "Best deal" };
export interface Ranked<T> { site: T; metres: number | null; score: number }

/**
 * Sort a closer's sites for the phone list.
 *   nearest: distance from the closer (no location = by deal score)
 *   score  : deal score, highest first (nearer first on a tie)
 *   blend  : "nearest good deals" = rank by distance + rank by deal score (each 1 = best), lowest total first,
 *            ties to the nearer site. Equal weight, so a site that's both close and a strong deal rises to the
 *            top; no tuning value, so nothing to put in Settings.
 */
export function sortForCloser<T extends Stop>(sites: T[], me: { lat: number; lon: number } | null, scoreOf: (s: T) => number,
  mode: CloserSort = "blend"): Ranked<T>[] {
  const rows: Ranked<T>[] = sites.map((s) => ({ site: s, metres: me ? metres(me.lat, me.lon, s.lat, s.lon) : null, score: scoreOf(s) }));
  const byDist = (a: Ranked<T>, b: Ranked<T>) => (a.metres ?? 0) - (b.metres ?? 0);
  const byScore = (a: Ranked<T>, b: Ranked<T>) => b.score - a.score || byDist(a, b);
  if (mode === "score" || !me) return rows.sort(byScore);
  if (mode === "nearest") return rows.sort((a, b) => byDist(a, b) || b.score - a.score);
  // competition ranking (1, 2, 2, 4): equal values share a rank
  const rank = (key: (r: Ranked<T>) => number) => {
    const sorted = [...rows].sort((a, b) => key(a) - key(b));
    const m = new Map<Ranked<T>, number>();
    sorted.forEach((r, i) => m.set(r, i > 0 && key(sorted[i - 1]) === key(r) ? m.get(sorted[i - 1])! : i + 1));
    return m;
  };
  const dr = rank((r) => r.metres ?? 0), sr = rank((r) => -r.score);
  return rows.sort((a, b) => dr.get(a)! + sr.get(a)! - (dr.get(b)! + sr.get(b)!) || byDist(a, b));
}
