/**
 * End to end on the database: route_facts() -> lib/routePlan.ts buildRoute() -> create_route(), the same steps
 * lib/routeServer.ts ensureRoute() runs, over several days: carry-over in walking order, a no-answer coming back
 * after 3 days with its try count, and a third no-answer ending the re-knocks.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { ALICE, useTestDb } from "./harness";
import { avgDoors, buildRoute, routeSize, type PrevStop, type RouteSite } from "../../lib/routePlan";
import { addDays } from "../../lib/calendar";

const h = useTestDb("flow");
const q = async (sql: string, p: unknown[] = []) => (await h.db.query(sql, p)).rows;
const T = "10000000-0000-0000-0000-000000000001";
let today = "";
const day = (n: number) => addDays(today, n);
const noonNz = (d: string) => `${d}T00:00:00Z`; // 1pm NZDT / noon NZST: always that NZ day

beforeAll(async () => {
  today = (await q("select to_char((now() at time zone 'Pacific/Auckland')::date, 'YYYY-MM-DD') as d"))[0].d;
  // eight more sites in Alice's patch, in a line going east
  for (let i = 1; i <= 8; i++)
    await q("insert into sites (site_id, address, suburb, tier, lat, lon, territory_id, fits_2bed, rent_2bed_median) values ($1, $2, 'Henderson', 'tier1', -36.88, $3, $4, true, 600)",
      [`F${i}`, `${i} Flow St`, 174.70 + i * 0.001, T]);
});

async function build(d: string, size: number) {
  const facts = (await q("select route_facts($1, $2::date) as f", [ALICE, d]))[0].f as {
    closer: { route_size: number | null; route_auto: boolean }; prev: { route_date: string; stops: PrevStop[] } | null;
    sites: RouteSite[]; taken: string[]; doors: { day: string; doors: number }[] };
  const s = routeSize({ ...facts.closer, route_size: size }, avgDoors(facts.doors, 7, d), { closer_route_size: 50 });
  const b = buildRoute({ day: d, size: s.size, prev: facts.prev, sites: facts.sites, taken: facts.taken, settings: { closer_route_size: 50 },
    scoreOf: (x) => -Number(String(x.site_id).replace(/\D/g, "") || 0) });   // lower number = better deal, for a fixed order
  const id = (await q("select create_route($1, $2::date, $3, $4, $5::jsonb, 'cron') as id", [ALICE, d, s.size, s.note, JSON.stringify(b.stops)]))[0].id;
  return { id, b, stops: await q("select site_id, reason, reason_detail, reknock_try from route_stops where route_id = $1 order by position", [id]) };
}
const knock = (site: string, type: string, d: string) =>
  q("insert into activities (site_id, closer_id, type, recorded_at) values ($1, $2, $3, $4)", [site, ALICE, type, noonNz(d)]);

describe("a week of routes", () => {
  it("day 1: new stops, best deals walked nearest-first", async () => {
    const r = await build(day(-6), 4);
    expect(r.stops.map((s) => s.reason)).toEqual(["new", "new", "new", "new"]);
    expect(r.stops.map((s) => s.site_id).sort()).toEqual(["A1", "A2", "F1", "F2"]);
    expect((await build(day(-6), 9)).id).toBe(r.id);  // same day again: the saved route, unchanged
  });
  it("day 2 starts with day 1's unvisited stops in their original order", async () => {
    const d1 = (await q("select site_id from route_stops rs join routes r on r.id = rs.route_id where r.route_date = $1::date order by position", [day(-6)])).map((x) => x.site_id);
    await knock(d1[1], "no_answer", day(-6));          // visited the 2nd stop only
    const r = await build(day(-5), 4);
    expect(r.b.carried).toBe(3);
    expect(r.stops.slice(0, 3).map((s) => s.site_id)).toEqual([d1[0], d1[2], d1[3]]);
    expect(r.stops[0].reason_detail).toMatch(/^Carried over from /);
    expect(r.stops[3]).toMatchObject({ reason: "new" });
    expect(r.stops.map((s) => s.site_id)).not.toContain(d1[1]);   // no answer: not due for 3 days
  });
  it("a no-answer comes back after 3 days as try 2 of 3, then stops after the third", async () => {
    const d1 = (await q("select site_id from route_stops rs join routes r on r.id = rs.route_id where r.route_date = $1::date order by position", [day(-6)])).map((x) => x.site_id);
    const na = d1[1];
    // day 2 route visited in full
    for (const s of (await q("select site_id from route_stops rs join routes r on r.id = rs.route_id where r.route_date = $1::date", [day(-5)]))) await knock(s.site_id, "knocked", day(-5));
    const r = await build(day(-3), 3);  // 3 days after day 1
    const re = r.stops.find((s) => s.site_id === na);
    expect(re).toMatchObject({ reason: "reknock", reknock_try: 2, reason_detail: "Re-knock: no answer, try 2 of 3" });
    await knock(na, "no_answer", day(-3));
    for (const s of r.stops) if (s.site_id !== na) await knock(s.site_id, "knocked", day(-3));
    const r2 = await build(day(0), 8);
    expect(r2.stops.map((s) => s.site_id)).toContain(na);
    expect(r2.stops.find((s) => s.site_id === na)).toMatchObject({ reknock_try: 3, reason_detail: "Re-knock: no answer, try 3 of 3" });
    await knock(na, "no_answer", day(0));
    const r3 = await build(day(5), 8);
    expect(r3.stops.map((s) => s.site_id)).not.toContain(na);   // 3 no-answers: done
  });
  it("visits on the day mark the stops and closer_days reports completion and doors", async () => {
    const rows = await q("select day::text as day, stops, visited, doors from closer_days($1::date, $2::date) where closer_id = $3 order by day", [day(-6), day(0), ALICE]);
    expect(rows.every((r) => r.stops >= r.visited)).toBe(true);
    expect(rows.find((r) => r.day === day(-6))).toMatchObject({ stops: 4, visited: 1, doors: 1 });
    expect(rows.find((r) => r.day === day(-5))).toMatchObject({ stops: 4, visited: 4, doors: 4 });
  });
});
