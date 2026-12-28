import { describe, expect, it } from "vitest";
import { dealRoute, metres, sortForCloser } from "../lib/route";
import { addDays, bucketByDay, dayRange, nzDay, weekDays, weekStart } from "../lib/calendar";

const me = { lat: -36.88, lon: 174.63 };
// a: 100 m away, score 20 | b: 300 m, 90 | c: 200 m, 60 | d: 1 km, 95
const at = (m: number) => ({ lat: -36.88 - m / 111195, lon: 174.63 });
const sites = [
  { site_id: "a", ...at(100), score: 20 },
  { site_id: "b", ...at(300), score: 90 },
  { site_id: "c", ...at(200), score: 60 },
  { site_id: "d", ...at(1000), score: 95 },
];
const ids = (r: { site: { site_id: string } }[]) => r.map((x) => x.site.site_id);

describe("closer list sorting", () => {
  it("nearest", () => expect(ids(sortForCloser(sites, me, (s) => s.score, "nearest"))).toEqual(["a", "c", "b", "d"]));
  it("best deal", () => expect(ids(sortForCloser(sites, me, (s) => s.score, "score"))).toEqual(["d", "b", "c", "a"]));
  it("nearest good deals = distance rank + score rank, ties to the nearer", () => {
    // ranks (dist, score): a 1+4=5, c 2+3=5, b 3+2=5, d 4+1=5 -> all tie -> by distance
    expect(ids(sortForCloser(sites, me, (s) => s.score))).toEqual(["a", "c", "b", "d"]);
    const s2 = sites.map((s) => (s.site_id === "a" ? { ...s, score: 10 } : s.site_id === "c" ? { ...s, score: 99 } : s));
    // a 1+4=5, c 2+1=3, b 3+3=6, d 4+2=6
    expect(ids(sortForCloser(s2, me, (s) => s.score))).toEqual(["c", "a", "b", "d"]);
  });
  it("reports distance in metres, and falls back to deal score with no location", () => {
    const r = sortForCloser(sites, me, (s) => s.score, "nearest");
    expect(r[0].metres).toBeCloseTo(100, -1);
    expect(ids(sortForCloser(sites, null, (s) => s.score, "nearest"))).toEqual(["d", "b", "c", "a"]);
    expect(sortForCloser(sites, null, (s) => s.score)[0].metres).toBeNull();
  });
});

describe("deal-score route", () => {
  it("keeps the best deals, then walks them nearest-first", () => {
    const r = dealRoute(sites, me, 2, (s) => s.score);
    expect(r.map((s) => s.site_id)).toEqual(["b", "d"]);
    expect(dealRoute(sites, me, 3, (s) => s.score).map((s) => s.site_id)).toEqual(["c", "b", "d"]);
  });
  it("is the nearest-neighbour route without a score", () => {
    expect(dealRoute(sites, me, 4).map((s) => s.site_id)).toEqual(["a", "c", "b", "d"]);
    expect(metres(me.lat, me.lon, at(100).lat, at(100).lon)).toBeCloseTo(100, 0);
  });
});

describe("calendar weeks in NZ time", () => {
  it("weeks start on Monday", () => {
    expect(weekStart("2026-12-31")).toBe("2026-12-28"); // Thursday -> Monday
    expect(weekStart("2026-12-28")).toBe("2026-12-28");
    expect(weekStart("2027-01-03")).toBe("2026-12-28"); // Sunday
    expect(weekDays("2026-12-30")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(addDays("2027-04-04", 1)).toBe("2027-04-05"); // across the end of daylight saving
  });
  it("buckets by the Auckland day, not UTC", () => {
    const v = [
      { id: 1, at: "2026-12-28T10:30:00Z" }, // Mon 28 Dec 23:30 NZDT
      { id: 2, at: "2026-12-28T11:30:00Z" }, // Tue 29 Dec 00:30 NZDT
      { id: 3, at: "2026-12-27T20:00:00Z" }, // Mon 28 Dec 09:00 NZDT
      { id: 4, at: "2027-01-03T12:00:00Z" }, // Mon 4 Jan 01:00 NZDT: next week, dropped
    ];
    const b = bucketByDay(v, (x) => x.at, weekDays("2026-12-28"));
    expect(b["2026-12-28"].map((x) => x.id)).toEqual([3, 1]);
    expect(b["2026-12-29"].map((x) => x.id)).toEqual([2]);
    expect(Object.values(b).flat()).toHaveLength(3);
    expect(nzDay("2026-06-30T12:30:00Z")).toBe("2026-07-01"); // NZST (+12)
  });
  it("day ranges cover whole Auckland days", () => {
    const r = dayRange("2026-12-28", "2027-01-03");
    expect(r.from.toISOString()).toBe("2026-12-27T11:00:00.000Z");
    expect(r.to.toISOString()).toBe("2027-01-03T11:00:00.000Z");
    expect(dayRange("2026-07-01").from.toISOString()).toBe("2026-06-30T12:00:00.000Z");
  });
});
