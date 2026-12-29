import { describe, expect, it } from "vitest";
import {
  distanceText, distanceToRef, flagReason, fmtMetres, knockFlag, knockSettings, KNOCK_DEFAULTS, nzShort, offsetLatLng, parseVisit, statusLine,
  type Visit,
} from "../lib/knock";
import { STATUS_LEGEND, statusColour, statusKey, statusPie } from "../components/map/colours";
import { SITE_STATUSES } from "../lib/types";
import { applyFilters, activeFilterCount, parseFilters, parsePoints, type MapPoint } from "../lib/points";
import { buildRows, COLUMN, rowsToCsv, sortRows } from "../lib/listColumns";

const SITE = { lat: -36.88, lon: 174.63 };
const sq = (e0: number, n0: number, e1: number, n1: number): [number, number][] => {
  const c = (e: number, n: number) => { const p = offsetLatLng(SITE.lat, SITE.lon, e, n); return [p.lng, p.lat] as [number, number]; };
  return [c(e0, n0), c(e1, n0), c(e1, n1), c(e0, n1), c(e0, n0)];
};
const at = (e: number, n: number) => offsetLatLng(SITE.lat, SITE.lon, e, n);

describe("distance to the house or site point", () => {
  const house = sq(-5, -5, 5, 5);
  it("is 0 inside the outline, the nearest edge outside it", () => {
    let p = at(1, 2);
    expect(distanceToRef(SITE, house, p.lat, p.lng)).toBe(0);
    p = at(17, 0);
    expect(distanceToRef(SITE, house, p.lat, p.lng)).toBeCloseTo(12, 1);
    p = at(8, 9);                                           // off the corner: 3, 4 -> 5
    expect(distanceToRef(SITE, house, p.lat, p.lng)).toBeCloseTo(5, 1);
    p = at(0, -305);
    expect(distanceToRef(SITE, house, p.lat, p.lng)).toBeCloseTo(300, 0);
  });
  it("works for an L-shaped (concave) outline", () => {
    const L: [number, number][] = [[0, 0], [20, 0], [20, 5], [5, 5], [5, 20], [0, 20], [0, 0]].map(([e, n]) => {
      const p = offsetLatLng(SITE.lat, SITE.lon, e, n); return [p.lng, p.lat] as [number, number];
    });
    const notch = at(12, 12);                               // in the notch: 7 m from both inner edges
    expect(distanceToRef(SITE, L, notch.lat, notch.lng)).toBeCloseTo(7, 1);
    const arm = at(15, 2);
    expect(distanceToRef(SITE, L, arm.lat, arm.lng)).toBe(0);
  });
  it("falls back to the site point when there's no outline", () => {
    const p = at(30, 40);
    expect(distanceToRef(SITE, null, p.lat, p.lng)).toBeCloseTo(50, 1);
    expect(distanceToRef(SITE, [], p.lat, p.lng)).toBeCloseTo(50, 1);
  });
  it("metres per degree match a known distance (1/1000 degree of latitude is ~111 m)", () => {
    expect(distanceToRef(SITE, null, SITE.lat + 0.001, SITE.lon)).toBeCloseTo(110.95, 0);
  });
});

describe("flag rule", () => {
  const s = KNOCK_DEFAULTS;
  it("ok within 75 m and accuracy 100 m or better; amber over 75 m or accuracy worse than 100 m; red over 300 m", () => {
    expect(knockFlag(0, 5, s)).toBe("ok");
    expect(knockFlag(75, 100, s)).toBe("ok");
    expect(knockFlag(75.1, 5, s)).toBe("amber");
    expect(knockFlag(10, 101, s)).toBe("amber");
    expect(knockFlag(300, 5, s)).toBe("amber");
    expect(knockFlag(301, 5, s)).toBe("red");
    expect(knockFlag(301, 500, s)).toBe("red");
    expect(knockFlag(10, null, s)).toBe("ok");
    expect(knockFlag(null, 5, s)).toBe("no_gps");
  });
  it("uses the Settings thresholds (and defaults for anything missing)", () => {
    expect(knockSettings({ knock_amber_m: 50, knock_red_m: "200", knock_max_accuracy_m: null })).toEqual({ knock_amber_m: 50, knock_red_m: 200, knock_max_accuracy_m: 100 });
    expect(knockFlag(60, 5, knockSettings({ knock_amber_m: 50 }))).toBe("amber");
    expect(knockSettings(null)).toEqual(KNOCK_DEFAULTS);
  });
  it("explains itself with the numbers", () => {
    expect(flagReason(180, 8, "house", s)).toBe("180 m from the house is over the 75 m amber line; GPS accuracy ±8 m.");
    expect(flagReason(12, 150, "house", s)).toBe("12 m from the house; GPS accuracy ±150 m is worse than 100 m.");
    expect(flagReason(1450, 8, "site", s)).toBe("1.4 km from the site point: over the 300 m red line. GPS accuracy ±8 m.");
    expect(flagReason(12, 8, "house", s)).toBe("12 m from the house: within 75 m, GPS accuracy ±8 m.");
    expect(flagReason(null, null, null, s)).toMatch(/No GPS/);
    expect(fmtMetres(999.6)).toBe("1000 m");
    expect(fmtMetres(12500)).toBe("13 km");
  });
  it("distance text marks ✓ / ⚠ / ✕ and names the reference", () => {
    expect(distanceText(12, 8, "house", s)).toEqual({ text: "12 m from house ✓", flag: "ok" });
    expect(distanceText(120, 8, "site", s)).toEqual({ text: "120 m from site point ⚠", flag: "amber" });
    expect(distanceText(12, 140, "house", s)).toEqual({ text: "12 m from house · GPS ±140 m ⚠", flag: "amber" });
    expect(distanceText(400, 8, "house", s)).toEqual({ text: "400 m from house ✕", flag: "red" });
    expect(distanceText(null, null, null, s)).toEqual({ text: "No GPS", flag: "no_gps" });
  });
});

describe("status line (NZ time)", () => {
  const now = Date.parse("2026-12-29T00:00:00Z");
  const name = (id: string | null) => (id === "u1" ? "Aroha" : "Closer");
  it("formats NZ time: daylight saving in January, standard time in July, year only when not this year", () => {
    expect(nzShort(Date.parse("2026-01-14T03:12:00Z") / 1000, now)).toBe("14 Jan 4:12pm");   // NZDT +13
    expect(nzShort("2026-07-14T03:12:00Z", now)).toBe("14 Jul 3:12pm");                     // NZST +12
    expect(nzShort("2025-12-31T20:05:00Z", now)).toBe("1 Jan 9:05am");                      // already 2026 in NZ
    expect(nzShort("2025-06-01T00:00:00Z", now)).toBe("1 Jun 2025 12:00pm");
  });
  it("reads like the brief", () => {
    const v: Visit = { type: "not_now", at: Date.parse("2026-01-14T03:12:00Z") / 1000, closer: "u1", m: 12, ref: "house", acc: 6 };
    expect(statusLine(v, name, KNOCK_DEFAULTS, now).text).toBe("Knocked · Aroha · 14 Jan 4:12pm · Not now · 12 m from house ✓");
    expect(statusLine({ ...v, m: 180 }, name, KNOCK_DEFAULTS, now)).toMatchObject({ flag: "amber", dist: "180 m from house ⚠" });
    expect(statusLine({ ...v, m: 450, ref: "site" }, name, KNOCK_DEFAULTS, now)).toMatchObject({ flag: "red", dist: "450 m from site point ✕" });
    expect(statusLine({ ...v, type: "knocked" }, name, KNOCK_DEFAULTS, now).lead).toBe("Knocked · Aroha · 14 Jan 4:12pm · Spoke");
    expect(statusLine({ ...v, type: "flyer_delivered", m: 8 }, name, KNOCK_DEFAULTS, now).text).toBe("Flyer delivered · Aroha · 14 Jan 4:12pm · 8 m from house ✓");
    expect(statusLine({ ...v, m: null, ref: null, acc: null }, name, KNOCK_DEFAULTS, now).text).toBe("Knocked · Aroha · 14 Jan 4:12pm · Not now · No GPS");
    expect(statusLine(null, name, KNOCK_DEFAULTS, now)).toEqual({ lead: "Not visited yet", dist: null, flag: null, text: "Not visited yet" });
  });
  it("parses map_points index 27", () => {
    expect(parseVisit(null)).toBeNull();
    expect(parseVisit(["no_answer", 1700000000, "u1", 12, "house", 9])).toEqual({ type: "no_answer", at: 1700000000, closer: "u1", m: 12, ref: "house", acc: 9 });
    expect(parseVisit(["no_answer", 1700000000, "u1", null, null, null])).toMatchObject({ m: null, ref: null, acc: null });
  });
});

describe("colour by status", () => {
  it("every site status has a legend entry and a colour; not interested and no hawkers share one", () => {
    for (const s of SITE_STATUSES) expect(STATUS_LEGEND.some((e) => e.statuses.includes(s))).toBe(true);
    expect(statusColour("not_interested")).toBe(statusColour("no_hawkers"));
    expect(statusKey("no_hawkers")).toBe("not_interested");
    expect(statusColour("new")).toBe(STATUS_LEGEND[0].colour);
    expect(statusColour("something else")).toBe(STATUS_LEGEND[0].colour);
    const colours = STATUS_LEGEND.map((e) => e.colour);
    expect(new Set(colours).size).toBe(colours.length);
    expect(STATUS_LEGEND.map((e) => e.label)).toEqual(["Not visited", "Flyer delivered", "No answer", "Spoke", "Not now",
      "Renting · landlord pack", "Lead", "Visit booked", "Signed", "Not interested / no hawkers"]);
  });
  it("a cluster's pie has a slice per outcome, sized by count, in legend order", () => {
    const pie = statusPie(new Map([["signed", 1], ["new", 3]]));
    expect(pie).toBe(`conic-gradient(${statusColour("new")} 0.0deg 270.0deg, ${statusColour("signed")} 270.0deg 360.0deg)`);
    expect(statusPie(new Map())).toBe(STATUS_LEGEND[0].colour);
  });
});

// ---- list columns and filters ---------------------------------------------------------------------------------------
const base = (id: string, visit: unknown) => [id, -36.88, 174.63, 1, "new", null, null, "Henderson", "Henderson", true, false, false, false, false,
  null, 600, 700, 600, true, false, "both", 10, 10, [], null, null, null, visit];
const pts: MapPoint[] = parsePoints([
  base("ok", ["not_now", 1766000000, "u1", 12, "house", 6]),
  base("amber", ["no_answer", 1766100000, "u2", 120, "house", 8]),
  base("vague", ["no_answer", 1765900000, "u1", 10, "house", 250]),
  base("red", ["lead", 1766200000, "u2", 900, "site", 5]),
  base("nogps", ["not_interested", 1765800000, "u1", null, null, null]),
  base("never", null),
]);
const ids = (p: { id: string }[]) => p.map((x) => x.id);

describe("list: last visit columns", () => {
  const ctx = { closerName: new Map([["u1", "Aroha"], ["u2", "Ben"]]), knock: KNOCK_DEFAULTS };
  const rows = buildRows(pts, ctx);
  it("builds Last visited, Visited by, Last outcome, Distance from house with the flag", () => {
    const r = rows.find((x) => x.id === "ok")!;
    expect(r).toMatchObject({ visit: 1766000000, visitor: "Aroha", outcome: "not_now", dist: 12, distRef: "house", acc: 6, flag: "ok" });
    expect(rows.find((x) => x.id === "vague")!.flag).toBe("amber");
    expect(rows.find((x) => x.id === "red")!.flag).toBe("red");
    expect(rows.find((x) => x.id === "nogps")!.flag).toBe("no_gps");
    expect(rows.find((x) => x.id === "never")).toMatchObject({ visit: null, visitor: null, outcome: null, dist: null, flag: null });
  });
  it("sorts by each new column, never-visited last either way", () => {
    expect(ids(sortRows(rows, [{ key: "dist", dir: "desc" }]))).toEqual(["red", "amber", "ok", "vague", "nogps", "never"]);
    expect(ids(sortRows(rows, [{ key: "dist", dir: "asc" }]))).toEqual(["vague", "ok", "amber", "red", "nogps", "never"]);
    expect(ids(sortRows(rows, [{ key: "visit", dir: "desc" }]))).toEqual(["red", "amber", "ok", "vague", "nogps", "never"]);
    expect(ids(sortRows(rows, [{ key: "visitor", dir: "asc" }, { key: "visit", dir: "asc" }]))).toEqual(["nogps", "vague", "ok", "amber", "red", "never"]);
    expect(ids(sortRows(rows, [{ key: "outcome", dir: "asc" }])).slice(0, 2)).toEqual(["red", "amber"]);   // Lead, No answer...
    expect(COLUMN.dist.label).toBe("Distance from house");
  });
  it("exports them as plain values", () => {
    const csv = rowsToCsv(rows.filter((r) => r.id === "ok"), ["visit", "visitor", "outcome", "dist"]);
    expect(csv.split(/\r?\n/)[1]).toBe("2025-12-18 08:33,Aroha,Not now,12");
  });
});

describe("filters: visited by, last outcome, knock check, distance, visit dates", () => {
  const f = (q: string) => ids(applyFilters(pts, parseFilters(new URLSearchParams(q)), { knock: KNOCK_DEFAULTS }));
  it("filters", () => {
    expect(f("visitor=u2")).toEqual(["amber", "red"]);
    expect(f("visitor=none")).toEqual(["never"]);
    expect(f("outcome=no_answer,none")).toEqual(["amber", "vague", "never"]);
    expect(f("knock=amber,red")).toEqual(["amber", "vague", "red"]);
    expect(f("knock=no_gps")).toEqual(["nogps"]);
    expect(f("dist_min=11&dist_max=200")).toEqual(["ok", "amber"]);
    expect(f("dist_max=50")).toEqual(["ok", "vague"]);
    // NZ days: 1766000000 = 2025-12-17 19:33 UTC = 18 Dec 08:33 NZDT
    expect(f("visit_from=2025-12-18&visit_to=2025-12-18")).toEqual(["ok"]);
  });
  it("a stricter Settings line flags more", () => {
    expect(ids(applyFilters(pts, parseFilters(new URLSearchParams("knock=amber")), { knock: { ...KNOCK_DEFAULTS, knock_amber_m: 10 } }))).toEqual(["ok", "amber", "vague"]);
  });
  it("counts the visit date pair and the distance range once", () => {
    expect(activeFilterCount(parseFilters(new URLSearchParams("visit_from=2025-01-01&visit_to=2025-02-01&dist_min=1&dist_max=2&knock=red")))).toBe(3);
  });
});
