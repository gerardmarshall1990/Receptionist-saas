import { describe, expect, it } from "vitest";
import { metres, nearestNeighbourRoute, routeLength } from "../lib/route";

describe("walking route", () => {
  it("measures distance", () => {
    expect(metres(-36.88, 174.63, -36.88, 174.63)).toBe(0);
    expect(metres(-36.88, 174.63, -36.889, 174.63)).toBeCloseTo(1000.8, 0); // ~111 km per degree
  });
  it("visits the nearest stop next and respects the limit", () => {
    const s = [0, 3, 1, 4, 2].map((i) => ({ site_id: String(i), lat: -36.88, lon: 174.63 + i * 0.001 }));
    const r = nearestNeighbourRoute(s, { lat: -36.88, lon: 174.6295 }, 4);
    expect(r.map((x) => x.site_id)).toEqual(["0", "1", "2", "3"]);
  });
  it("is shorter than a random order", () => {
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const s = Array.from({ length: 60 }, (_, i) => ({ site_id: String(i), lat: -36.88 + rnd() * 0.01, lon: 174.63 + rnd() * 0.01 }));
    const start = { lat: -36.88, lon: 174.63 };
    expect(routeLength(nearestNeighbourRoute(s, start, 60), start)).toBeLessThan(routeLength(s, start) * 0.5);
  });
  it("starts from the first site when there's no location", () => {
    expect(nearestNeighbourRoute([{ site_id: "a", lat: 0, lon: 0 }], null, 5)).toHaveLength(1);
  });
});
