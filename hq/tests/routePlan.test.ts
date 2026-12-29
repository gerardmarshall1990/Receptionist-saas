import { describe, expect, it } from "vitest";
import { avgDoors, buildRoute, reknockDue, routeSize, type PrevStop, type RouteSite } from "../lib/routePlan";

const S = { closer_route_size: 50, reknock_no_answer_days: 3, reknock_no_answer_max: 3, reknock_not_now_months: 6, reknock_renting_days: 30,
  route_auto_days: 7, route_auto_uplift_pct: 20, route_auto_min: 30, route_auto_max: 80 };
// noon NZ on a day, as an ISO instant
const at = (day: string) => new Date(`${day}T00:00:00Z`).toISOString();
const site = (id: string, i: number, extra: Partial<RouteSite> = {}): RouteSite => ({ site_id: id, lat: -36.88, lon: 174.63 + i * 0.001, status: "new", ...extra });
const prev = (ids: string[], visited: string[] = [], since: string[] = []): PrevStop[] => ids.map((id, i) => ({
  site_id: id, position: i + 1, reason: "new", reason_detail: "New", reknock_try: null, carried_from: null,
  visited: visited.includes(id), knocked_since: since.includes(id) }));

describe("re-knock rules", () => {
  it("no answer: due after 3 NZ calendar days, counting tries up to the max", () => {
    const s = site("a", 0, { status: "no_answer", last_at: at("2026-12-28"), no_answer_streak: 1 });
    expect(reknockDue(s, "2026-12-30", S)).toMatchObject({ due: false, dueDay: "2026-12-31" });
    expect(reknockDue(s, "2026-12-31", S)).toMatchObject({ due: true, tryNo: 2, detail: "Re-knock: no answer, try 2 of 3" });
    expect(reknockDue({ ...s, no_answer_streak: 2 }, "2026-12-31", S)).toMatchObject({ due: true, tryNo: 3, detail: "Re-knock: no answer, try 3 of 3" });
    expect(reknockDue({ ...s, no_answer_streak: 3 }, "2027-02-01", S)).toMatchObject({ due: false, detail: expect.stringMatching(/no more re-knocks \(max 3/) });
    expect(reknockDue({ ...s, no_answer_streak: 3 }, "2027-02-01", { ...S, reknock_no_answer_max: 4 })).toMatchObject({ due: true, tryNo: 4 });
  });
  it("not now after 6 months (calendar months), renting after 30 days", () => {
    const nn = site("b", 0, { status: "not_now", last_at: at("2026-08-31") });
    expect(reknockDue(nn, "2027-02-27", S).due).toBe(false);
    expect(reknockDue(nn, "2027-02-28", S)).toMatchObject({ due: true, dueDay: "2027-02-28", detail: "Re-knock: not now (6 months on)" });
    const r = site("c", 0, { status: "renting_landlord_pack", last_at: at("2026-12-01") });
    expect(reknockDue(r, "2026-12-30", S).due).toBe(false);
    expect(reknockDue(r, "2026-12-31", S)).toMatchObject({ due: true, detail: "Re-knock: renting · landlord pack (30 days on)" });
    expect(reknockDue(r, "2026-12-20", { ...S, reknock_renting_days: 10 }).due).toBe(true);
  });
  it("never re-knocks not interested, no hawkers or do-not-knock", () => {
    for (const status of ["not_interested", "no_hawkers", "knocked", "lead", "signed"])
      expect(reknockDue(site("x", 0, { status, last_at: at("2020-01-01") }), "2026-12-31", S).due).toBe(false);
    expect(reknockDue(site("x", 0, { status: "no_answer", last_at: at("2020-01-01"), no_answer_streak: 1, do_not_knock: true }), "2026-12-31", S).due).toBe(false);
  });
  it("uses the NZ day of the outcome (11pm NZ on the 28th is still the 28th)", () => {
    const late = site("a", 0, { status: "no_answer", last_at: "2026-12-28T10:30:00Z", no_answer_streak: 1 }); // 23:30 NZDT
    expect(reknockDue(late, "2026-12-31", S).due).toBe(true);
  });
});

describe("building a day route", () => {
  const day = "2026-12-30";
  it("starts with yesterday's unvisited stops in their original order, then fills up to the size", () => {
    const sites = Array.from({ length: 30 }, (_, i) => site(`s${i}`, i));
    const p = { route_date: "2026-12-29", stops: prev(["s9", "s3", "s7", "s1", "s5"], ["s3"], ["s1"]) };
    const r = buildRoute({ day, size: 10, prev: p, sites, settings: S, scoreOf: (s) => Number(s.site_id.slice(1)) });
    expect(r.stops.slice(0, 3).map((x) => x.site_id)).toEqual(["s9", "s7", "s5"]);
    expect(r.stops.slice(0, 3).every((x) => x.reason === "carried" && x.reason_detail.startsWith("Carried over from Tue 29 Dec"))).toBe(true);
    expect(r.carried).toBe(3);
    expect(r.stops).toHaveLength(10);
    expect(r.stops.map((x) => x.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // the 7 new ones are the best deal scores not already used (29..23)
    expect(r.stops.slice(3).map((x) => x.site_id).sort()).toEqual(["s23", "s24", "s25", "s26", "s27", "s28", "s29"]);
    expect(r.stops.slice(3).every((x) => x.reason === "new")).toBe(true);
  });
  it("carry-over is capped at the route size and skips sites gone off the list or taken", () => {
    const sites = Array.from({ length: 6 }, (_, i) => site(`s${i}`, i));
    const p = { route_date: "2026-12-26", stops: prev(["s0", "gone", "s1", "s2", "s3"]) };
    const r = buildRoute({ day, size: 2, prev: p, sites, taken: ["s0"], settings: S });
    expect(r.stops.map((x) => x.site_id)).toEqual(["s1", "s2"]);
    expect(r.stops[0].reason_detail).toBe("Carried over from Sat 26 Dec");
    expect(r.carriedFrom).toBe("2026-12-26");
  });
  it("picks due re-knocks before new sites and explains each", () => {
    const sites = [
      site("n1", 1), site("n2", 2), site("n3", 3),
      site("r1", 4, { status: "no_answer", last_at: at("2026-12-26"), no_answer_streak: 1 }),
      site("r2", 5, { status: "no_answer", last_at: at("2026-12-29"), no_answer_streak: 1 }),   // not due yet
      site("r3", 6, { status: "no_answer", last_at: at("2026-12-01"), no_answer_streak: 3 }),   // tried 3 times
      site("r4", 7, { status: "renting_landlord_pack", last_at: at("2026-11-01") }),
    ];
    const r = buildRoute({ day, size: 3, prev: null, sites, settings: S, scoreOf: () => 1 });
    const ids = r.stops.map((x) => x.site_id);
    expect(ids).toHaveLength(3);
    expect(ids).toEqual(expect.arrayContaining(["r1", "r4"]));
    expect(ids).not.toContain("r2");
    expect(ids).not.toContain("r3");
    expect(r.reknocks).toBe(2);
    expect(r.fresh).toBe(1);
    const r1 = r.stops.find((x) => x.site_id === "r1")!;
    expect(r1).toMatchObject({ reason: "reknock", reknock_try: 2, reason_detail: "Re-knock: no answer, try 2 of 3" });
  });
  it("a carried re-knock keeps its reason", () => {
    const sites = [site("r1", 1, { status: "no_answer", last_at: at("2026-12-20"), no_answer_streak: 2 })];
    const p = { route_date: "2026-12-29", stops: [{ ...prev(["r1"])[0], reason: "reknock" as const, reason_detail: "Re-knock: no answer, try 3 of 3", reknock_try: 3 }] };
    const r = buildRoute({ day, size: 5, prev: p, sites, settings: S });
    expect(r.stops).toEqual([expect.objectContaining({ site_id: "r1", reason: "carried", reknock_try: 3,
      reason_detail: "Carried over from Tue 29 Dec · Re-knock: no answer, try 3 of 3" })]);
  });
  it("walks the new stops nearest-first from the last carried stop", () => {
    const sites = [site("c", 0), site("far", 9), site("mid", 5), site("near", 1)];
    const r = buildRoute({ day, size: 4, prev: { route_date: "2026-12-29", stops: prev(["c"]) }, sites, settings: S });
    expect(r.stops.map((x) => x.site_id)).toEqual(["c", "near", "mid", "far"]);
  });
  it("never puts do-not-knock or already-knocked sites on", () => {
    const sites = [site("a", 0, { do_not_knock: true }), site("b", 1, { status: "not_interested", last_at: at("2020-01-01") }), site("c", 2)];
    expect(buildRoute({ day, size: 5, prev: null, sites, settings: S }).stops.map((x) => x.site_id)).toEqual(["c"]);
  });
});

describe("route size", () => {
  it("default, per closer, or Auto = average doors + 20% within 30-80", () => {
    expect(routeSize({}, { avg: null, days: 0 }, S)).toMatchObject({ size: 50, note: "Default from Settings" });
    expect(routeSize({ route_size: 35 }, { avg: null, days: 0 }, S)).toMatchObject({ size: 35, note: "Set for this closer" });
    expect(routeSize({ route_auto: true }, { avg: 40, days: 7 }, S)).toMatchObject({ size: 48, note: "Auto: 40.0 doors a day (last 7 working days) + 20% = 48" });
    expect(routeSize({ route_auto: true, route_size: 35 }, { avg: 10, days: 3 }, S)).toMatchObject({ size: 30, note: expect.stringMatching(/= 12, kept within 30–80: 30$/) });
    expect(routeSize({ route_auto: true }, { avg: 90, days: 7 }, S).size).toBe(80);
    expect(routeSize({ route_auto: true }, { avg: null, days: 0 }, S)).toMatchObject({ size: 50, note: expect.stringMatching(/no doors recorded yet/) });
    expect(routeSize({ route_auto: true }, { avg: 50, days: 7 }, { ...S, route_auto_uplift_pct: 0, route_auto_max: 100 }).size).toBe(50);
  });
  it("averages the last 7 working days before today (days with no doors don't count)", () => {
    const days = [
      { day: "2026-12-14", doors: 100 },                                   // older than the last 7 worked days
      ...["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23"].map((day) => ({ day, doors: 35 })),
      { day: "2026-12-24", doors: 0 }, { day: "2026-12-29", doors: 49 }, { day: "2026-12-30", doors: 99 },   // today is left out
    ];
    expect(avgDoors(days, 7, "2026-12-30")).toEqual({ avg: (35 * 6 + 49) / 7, days: 7 });
    expect(avgDoors([], 7, "2026-12-30")).toEqual({ avg: null, days: 0 });
  });
});

describe("campaign order for new stops", async () => {
  const { campaignRank } = await import("../lib/routeRank");
  const settings = { rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000, closer_route_size: 50 } as never;
  const mk = (id: string, m2: number, terr = "T1") => ({ site_id: id, lat: -36.88, lon: 174.63, status: "new", site_m2: m2, address: `${id} St`, territory_id: terr });
  it("follows the campaign's sort (site m², biggest first) and says so", () => {
    const sites = [mk("a", 500), mk("b", 900), mk("c", 700), mk("d", 2000, "OTHER")];
    const rank = campaignRank({ sites, campaigns: [{ territory_id: "T1", campaign_id: "c1", name: "Henderson Jan", sort: "m2:desc" }] }, settings)!;
    expect(rank.label).toMatch(/^campaign Henderson Jan: site m²/i);
    const r = buildRoute({ day: "2026-12-30", size: 3, prev: null, sites, settings: S, rankNew: rank, scoreOf: () => 0 });
    expect(r.stops.map((x) => x.site_id).sort()).toEqual(["a", "b", "c"]);   // campaign territory first, then m²
    expect(r.stops[0].reason_detail).toMatch(/^New · campaign Henderson Jan/);
    const r2 = buildRoute({ day: "2026-12-30", size: 2, prev: null, sites, settings: S, rankNew: rank, scoreOf: () => 0 });
    expect(r2.stops.map((x) => x.site_id).sort()).toEqual(["b", "c"]);
  });
  it("no campaign, two different sorts, or only keys the server can't use: deal score", () => {
    expect(campaignRank({ sites: [], campaigns: [] }, settings)).toBeNull();
    expect(campaignRank({ sites: [], campaigns: [{ territory_id: "T1", campaign_id: "1", name: "a", sort: "m2:desc" }, { territory_id: "T2", campaign_id: "2", name: "b", sort: "net:desc" }] }, settings)).toBeNull();
    expect(campaignRank({ sites: [], campaigns: [{ territory_id: "T1", campaign_id: "1", name: "a", sort: "status:asc" }] }, settings)).toBeNull();
  });
});
