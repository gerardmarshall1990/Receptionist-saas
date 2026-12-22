/**
 * Split sites into N territories of roughly equal count.
 * Balanced k-means on lat/lng (longitude scaled by cos(latitude) so distances are isotropic):
 *  1. k-means++ seeding (seeded RNG: the same input gives the same split).
 *  2. Each round, assign points to centres with a capacity of ceil(N/k): points with the most to lose
 *     (biggest gap between their nearest and second-nearest centre) choose first.
 *  3. Move centres to the mean; stop when assignments settle.
 * Polygons: concave hull of each cluster (concaveman), falling back to the convex hull.
 */
import concaveman from "concaveman";

export interface Pt { id: string; lat: number; lng: number }
export type Ring = [number, number][]; // [lng, lat]

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

export function balancedKMeans(points: Pt[], k: number, opts: { seed?: number; iterations?: number } = {}): number[] {
  const n = points.length;
  if (k < 1) throw new Error("k must be at least 1");
  if (n === 0) return [];
  k = Math.min(k, n);
  const lat0 = points.reduce((a, p) => a + p.lat, 0) / n;
  const cx = Math.cos((lat0 * Math.PI) / 180);
  const X = points.map((p) => p.lng * cx), Y = points.map((p) => p.lat);
  const rand = rng(opts.seed ?? 42);
  const d2 = (i: number, x: number, y: number) => (X[i] - x) ** 2 + (Y[i] - y) ** 2;

  // k-means++ seeding
  const cxs: number[] = [], cys: number[] = [];
  const first = Math.floor(rand() * n);
  cxs.push(X[first]); cys.push(Y[first]);
  const best = new Float64Array(n).fill(Infinity);
  while (cxs.length < k) {
    let total = 0;
    for (let i = 0; i < n; i++) { best[i] = Math.min(best[i], d2(i, cxs[cxs.length - 1], cys[cys.length - 1])); total += best[i]; }
    let t = rand() * total, pick = n - 1;
    for (let i = 0; i < n; i++) { t -= best[i]; if (t <= 0) { pick = i; break; } }
    cxs.push(X[pick]); cys.push(Y[pick]);
  }

  const cap = Math.ceil(n / k);
  let assign = new Array<number>(n).fill(-1);
  for (let it = 0; it < (opts.iterations ?? 25); it++) {
    const order: { i: number; prefs: number[]; gap: number }[] = [];
    for (let i = 0; i < n; i++) {
      const ds = cxs.map((x, c) => [d2(i, x, cys[c]), c] as const).sort((a, b) => a[0] - b[0]);
      order.push({ i, prefs: ds.map((d) => d[1]), gap: (ds[1]?.[0] ?? ds[0][0]) - ds[0][0] });
    }
    order.sort((a, b) => b.gap - a.gap);
    const size = new Array<number>(k).fill(0);
    const next = new Array<number>(n);
    for (const o of order) {
      const c = o.prefs.find((c) => size[c] < cap)!;
      next[o.i] = c; size[c]++;
    }
    const changed = next.some((c, i) => c !== assign[i]);
    assign = next;
    for (let c = 0; c < k; c++) {
      let sx = 0, sy = 0, m = 0;
      for (let i = 0; i < n; i++) if (assign[i] === c) { sx += X[i]; sy += Y[i]; m++; }
      if (m) { cxs[c] = sx / m; cys[c] = sy / m; }
    }
    if (!changed) break;
  }
  return assign;
}

export function convexHull(pts: [number, number][]): Ring {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  const h = lower.slice(0, -1).concat(upper.slice(0, -1));
  return [...h, h[0]];
}

/** Hull around a cluster, padded ~40 m so edge sites sit inside the line. */
export function hullPolygon(pts: Pt[], concave = true): { type: "Polygon"; coordinates: Ring[] } {
  const xy = pts.map((p) => [p.lng, p.lat] as [number, number]);
  let ring: Ring;
  if (xy.length < 3) {
    const [lng, lat] = xy[0] ?? [0, 0];
    const d = 0.0005;
    ring = [[lng - d, lat - d], [lng + d, lat - d], [lng + d, lat + d], [lng - d, lat + d], [lng - d, lat - d]];
  } else {
    ring = concave ? (concaveman(xy, 2, 0.002) as Ring) : convexHull(xy);
    if (ring.length < 4) ring = convexHull(xy);
  }
  return { type: "Polygon", coordinates: [offsetRing(ring, 0.0004)] };
}

/** Push every vertex outward along its corner bisector by `d` degrees (~40 m), so edge sites sit inside. */
export function offsetRing(ring: Ring, d: number): Ring {
  const pts = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n]; area += x1 * y2 - x2 * y1; }
  const sign = area > 0 ? 1 : -1; // CCW: outward normal of edge (dx,dy) is (dy,-dx)
  const out: Ring = pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const n1 = norm([(p[1] - a[1]) * sign, -(p[0] - a[0]) * sign]);
    const n2 = norm([(b[1] - p[1]) * sign, -(b[0] - p[0]) * sign]);
    let bx = n1[0] + n2[0], by = n1[1] + n2[1];
    const l = Math.hypot(bx, by);
    if (l < 1e-9) { bx = n1[0]; by = n1[1]; } else { bx /= l; by /= l; }
    const cos = Math.max(bx * n1[0] + by * n1[1], 0.35); // limit spikes at sharp corners
    return [p[0] + (bx * d) / cos, p[1] + (by * d) / cos] as [number, number];
  });
  return [...out, out[0]];
}

function norm([x, y]: [number, number]): [number, number] {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}

export function pointInRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const TERRITORY_COLOURS = ["#1F4D3A", "#F2694B", "#2D6CDF", "#8A5CD1", "#D69E2E", "#2F9E8F", "#B8432A", "#5B7F2B", "#C2417A", "#4A5568"];

export function splitTerritories(points: Pt[], k: number, namePrefix: string, seed = 42) {
  const assign = balancedKMeans(points, k, { seed });
  const groups = Array.from({ length: Math.min(k, points.length) }, () => [] as Pt[]);
  assign.forEach((c, i) => groups[c].push(points[i]));
  // name territories west -> east so the numbering reads naturally on the map
  const ordered = groups
    .map((g) => ({ g, x: g.reduce((a, p) => a + p.lng, 0) / Math.max(g.length, 1) }))
    .sort((a, b) => a.x - b.x);
  return ordered.map(({ g }, i) => ({
    name: `${namePrefix} ${i + 1}`,
    colour: TERRITORY_COLOURS[i % TERRITORY_COLOURS.length],
    site_ids: g.map((p) => p.id),
    polygon: hullPolygon(g),
  }));
}
