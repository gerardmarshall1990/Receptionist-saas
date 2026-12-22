import { describe, expect, it } from "vitest";
import { balancedKMeans, convexHull, pointInRing, splitTerritories, type Pt } from "../lib/territory";

function cloud(n: number, seed = 1): Pt[] {
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => ({ id: String(i), lat: -36.9 + r() * 0.1, lng: 174.6 + r() * 0.15 }));
}

describe("territory split", () => {
  it("gives every territory a roughly equal count", () => {
    const pts = cloud(1003);
    const a = balancedKMeans(pts, 7);
    const sizes = Array.from({ length: 7 }, (_, c) => a.filter((x) => x === c).length);
    expect(sizes.reduce((x, y) => x + y)).toBe(1003);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(Math.ceil(1003 / 7));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(Math.floor(1003 / 7) - 7);
  });
  it("keeps clusters compact: separated blobs aren't mixed", () => {
    const west = cloud(200, 3).map((p) => ({ ...p, lng: p.lng - 1 }));
    const east = cloud(200, 5).map((p, i) => ({ ...p, id: "e" + i, lng: p.lng + 1 }));
    const a = balancedKMeans([...west, ...east], 2);
    expect(new Set(a.slice(0, 200)).size).toBe(1);
    expect(new Set(a.slice(200)).size).toBe(1);
    expect(a[0]).not.toBe(a[200]);
  });
  it("is deterministic", () => {
    const pts = cloud(500);
    expect(balancedKMeans(pts, 5)).toEqual(balancedKMeans(pts, 5));
  });
  it("draws polygons that contain their sites", () => {
    const pts = cloud(600);
    const ts = splitTerritories(pts, 4, "Henderson");
    expect(ts).toHaveLength(4);
    const byId = new Map(pts.map((p) => [p.id, p]));
    for (const t of ts) {
      const ring = t.polygon.coordinates[0];
      const inside = t.site_ids.filter((id) => pointInRing(byId.get(id)!.lng, byId.get(id)!.lat, ring)).length;
      expect(inside / t.site_ids.length).toBe(1);
    }
    expect(ts.map((t) => t.name)).toEqual(["Henderson 1", "Henderson 2", "Henderson 3", "Henderson 4"]);
  });
  it("handles fewer sites than territories", () => {
    expect(splitTerritories(cloud(2), 5, "X")).toHaveLength(2);
  });
  it("convex hull is closed and contains interior points", () => {
    const h = convexHull([[0, 0], [2, 0], [2, 2], [0, 2], [1, 1]]);
    expect(h[0]).toEqual(h[h.length - 1]);
    expect(pointInRing(1, 1, h)).toBe(true);
    expect(pointInRing(3, 3, h)).toBe(false);
  });
});
