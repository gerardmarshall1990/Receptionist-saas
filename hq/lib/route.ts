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
