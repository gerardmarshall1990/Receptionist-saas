/**
 * Knock checks (migration 21): distance from the closer's GPS to the house (or site point) set on insert, the flag rule,
 * the latest visit in map_points (index 27), RLS unchanged, and knock_checks() (admin only, last 7 days).
 * Harness: Alice has A1/A2, Bob has B1, X1 is unassigned; first user is the admin. Sites sit at lat -36.88.
 */
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, useTestDb } from "./harness";
import { distanceToRef, knockFlag, KNOCK_DEFAULTS, offsetLatLng, parseVisit } from "../../lib/knock";

const h = useTestDb("knock");
const as = (...a: Parameters<typeof h.as>) => h.as(...a);
const q = async (sql: string, p: unknown[] = []) => (await h.db.query(sql, p)).rows;

const A1 = { lat: -36.88, lon: 174.63 };
const B1 = { lat: -36.88, lon: 174.64 };
// A1's house: a 10 m square whose west edge is 20 m east of the site point
const corner = (e: number, n: number) => { const p = offsetLatLng(A1.lat, A1.lon, e, n); return [p.lng, p.lat] as [number, number]; };
const HOUSE: [number, number][] = [corner(20, -5), corner(30, -5), corner(30, 5), corner(20, 5), corner(20, -5)];
const at = (site: { lat: number; lon: number }, e: number, n = 0) => offsetLatLng(site.lat, site.lon, e, n);

async function knock(uid: string, site: string, type: string, pos: { lat: number; lng: number } | null, acc: number | null = 5, recorded: string | null = null, extra = "") {
  const [r] = await as(uid, `insert into activities (site_id, closer_id, type, lat, lng, gps_accuracy, recorded_at${extra ? ", distance_m" : ""})
    values ($1, $2, $3, $4, $5, $6, $7${extra ? ", " + extra : ""}) returning id, distance_m, distance_ref`,
    [site, uid, type, pos?.lat ?? null, pos?.lng ?? null, acc, recorded]);
  return r as { id: number; distance_m: number | null; distance_ref: string | null };
}
const point = async (uid: string, id: string) => {
  const [m] = await as(uid, "select map_points() as m");
  return (m.m as unknown[][]).find((p) => p[0] === id);
};

describe("settings", () => {
  it("defaults 75 / 300 / 100 and a sane order", async () => {
    const [s] = await q("select knock_amber_m, knock_red_m, knock_max_accuracy_m from settings where id = 1");
    expect(s).toEqual({ knock_amber_m: 75, knock_red_m: 300, knock_max_accuracy_m: 100 });
    await expect(q("update settings set knock_red_m = 50 where id = 1")).rejects.toThrow(/check/);
    await expect(q("update settings set knock_max_accuracy_m = 0 where id = 1")).rejects.toThrow(/check/);
  });
});

describe("distance on insert", () => {
  it("measures to the house outline: 0 inside, nearest edge outside, same as lib/knock.ts", async () => {
    await q("insert into site_houses (site_id, ring) values ('A1', $1)", [JSON.stringify(HOUSE)]);
    const inside = await knock(ALICE, "A1", "no_answer", at(A1, 25, 1));
    expect(inside).toMatchObject({ distance_m: 0, distance_ref: "house" });
    const p = at(A1, 30 + 40, 0);                                   // 40 m east of the east wall
    const out = await knock(ALICE, "A1", "not_now", p);
    expect(out.distance_ref).toBe("house");
    expect(out.distance_m).toBeCloseTo(40, 0);
    expect(out.distance_m!).toBeCloseTo(distanceToRef(A1, HOUSE, p.lat, p.lng), 0);
    const diag = at(A1, 33, 9);                                      // off the NE corner: 3 east, 4 north = 5 m
    expect((await knock(ALICE, "A1", "no_answer", diag)).distance_m).toBeCloseTo(5, 0);
  });
  it("no house: measures to the site point", async () => {
    const r = await knock(ALICE, "A2", "no_answer", at(A1, 0, 120));
    expect(r.distance_ref).toBe("site");
    expect(r.distance_m).toBeCloseTo(120, 0);
  });
  it("no GPS: no distance (flag no_gps); a client-sent distance is ignored", async () => {
    const r = await knock(ALICE, "A2", "no_answer", null, null);
    expect(r).toMatchObject({ distance_m: null, distance_ref: null });
    const far = await knock(ALICE, "A2", "no_answer", at(A1, 500, 0), 5, null, "1");
    expect(far.distance_m).toBeCloseTo(500, 0);
    const [f] = await q("select knock_flag(null, null, 75, 300, 100) as a, knock_flag(80, 5, 75, 300, 100) as b, knock_flag(10, 150, 75, 300, 100) as c, knock_flag(301, 5, 75, 300, 100) as d, knock_flag(75, 100, 75, 300, 100) as e");
    expect(f).toEqual({ a: "no_gps", b: "amber", c: "amber", d: "red", e: "ok" });
    expect([knockFlag(null, null, KNOCK_DEFAULTS), knockFlag(80, 5, KNOCK_DEFAULTS), knockFlag(10, 150, KNOCK_DEFAULTS), knockFlag(301, 5, KNOCK_DEFAULTS), knockFlag(75, 100, KNOCK_DEFAULTS)])
      .toEqual(["no_gps", "amber", "amber", "red", "ok"]);
  });
  it("an offline save (older recorded_at) still gets its distance from the position", async () => {
    const r = await knock(ALICE, "A2", "no_answer", at(A1, 0, 60), 8, new Date(Date.now() - 2 * 86400e3).toISOString());
    expect(r.distance_m).toBeCloseTo(60, 0);
  });
});

describe("RLS and append-only unchanged", () => {
  it("closers still only write their own sites, can't edit activities, and only read houses they can see", async () => {
    await expect(knock(ALICE, "B1", "no_answer", at(B1, 0, 0))).rejects.toThrow(/row-level security/);
    await expect(as(ALICE, "update activities set distance_m = 0 where site_id = 'A1'")).rejects.toThrow(/permission denied|append-only/);
    await expect(q("update activities set distance_m = 0 where site_id = 'A1'")).rejects.toThrow(/append-only/);
    expect(await as(ALICE, "select site_id from site_houses")).toEqual([{ site_id: "A1" }]);
    expect(await as(BOB, "select site_id from site_houses")).toEqual([]);
    await expect(as(ALICE, "insert into site_houses (site_id, ring) values ('A2', '[]')")).rejects.toThrow(/row-level security/);
    expect((await as(BOB, "select count(*)::int as n from activities where site_id like 'A%'"))[0].n).toBe(0);
    await expect(as(null, "select map_points()")).rejects.toThrow(/permission denied/);
  });
});

describe("map_points latest visit (index 27)", () => {
  it("never visited = null; the earlier indexes are unchanged", async () => {
    const p = await point(ADMIN, "X1");
    expect(p).toHaveLength(28);
    expect(p![27]).toBeNull();
    expect(p![0]).toBe("X1");
  });
  it("the latest door outcome with who, when, metres, reference, accuracy", async () => {
    const t = "2026-12-20T03:12:00Z";
    await knock(BOB, "B1", "not_now", at(B1, 12, 0), 9, t);
    const v = parseVisit((await point(ADMIN, "B1"))![27]);
    expect(v).toEqual({ type: "not_now", at: Date.parse(t) / 1000, closer: BOB, m: 12, ref: "site", acc: 9 });
    // a flyer drop later never replaces a door outcome; an older offline knock doesn't replace a newer one
    await knock(BOB, "B1", "flyer_delivered", at(B1, 3, 0), 5);
    await knock(BOB, "B1", "no_answer", at(B1, 3, 0), 5, "2026-12-10T00:00:00Z");
    expect(parseVisit((await point(ADMIN, "B1"))![27])?.type).toBe("not_now");
    // the closer sees it too; an admin note isn't a visit
    await as(ADMIN, "insert into activities (site_id, closer_id, type) values ('B1', $1, 'admin_note')", [ADMIN]);
    expect(parseVisit((await point(BOB, "B1"))![27])?.type).toBe("not_now");
  });
  it("a flyer counts until a door outcome arrives", async () => {
    await knock(ALICE, "X1", "flyer_delivered", null, null).catch(() => null);  // not Alice's site: refused
    await q("insert into activities (site_id, closer_id, type, lat, lng) values ('X1', $1, 'flyer_delivered', $2, $3)", [BOB, at({ lat: -36.86, lon: 174.60 }, 0, 4).lat, at({ lat: -36.86, lon: 174.60 }, 0, 4).lng]);
    let v = parseVisit((await point(ADMIN, "X1"))![27]);
    expect(v).toMatchObject({ type: "flyer_delivered", m: 4, ref: "site" });
    await q("insert into activities (site_id, closer_id, type, recorded_at) values ('X1', $1, 'no_answer', now() - interval '3 days')", [BOB]);
    v = parseVisit((await point(ADMIN, "X1"))![27]);
    expect(v).toMatchObject({ type: "no_answer", m: null, ref: null });
  });
});

describe("knock_checks()", () => {
  it("is admin only", async () => {
    await expect(as(ALICE, "select knock_checks(7)")).rejects.toThrow(/only an admin/);
    await expect(as(null, "select knock_checks(7)")).rejects.toThrow(/permission denied/);
  });
  it("counts ok / amber / red / no GPS per closer over the last 7 days, % of knocks with GPS", async () => {
    const recent = new Date(Date.now() - 3600e3).toISOString();
    // Bob so far: not_now 12 m (2026-12-20: older than 7 days unless today is close), flyer 3 m, no_answer (old), X1 flyer 4 m, X1 no GPS
    await q("delete from site_houses where site_id = 'B1'");
    const add = (e: number, acc: number | null, rec: string | null = recent, gps = true) =>
      q("insert into activities (site_id, closer_id, type, lat, lng, gps_accuracy, recorded_at) values ('B1', $1, 'no_answer', $2, $3, $4, $5)",
        [BOB, gps ? at(B1, e).lat : null, gps ? at(B1, e).lng : null, acc, rec]);
    const before = (await as(ADMIN, "select knock_checks(7) as k"))[0].k;
    const b0 = before.closers.find((c: { closer_id: string }) => c.closer_id === BOB) ?? { knocks: 0, ok: 0, amber: 0, red: 0, no_gps: 0 };
    await add(10, 5);                 // ok
    await add(120, 5);                // amber: distance
    await add(20, 250);               // amber: accuracy
    await add(900, 5);                // red
    await add(0, null, recent, false); // no GPS
    await add(900, 5, new Date(Date.now() - 9 * 86400e3).toISOString()); // older than 7 days: not counted
    const k = (await as(ADMIN, "select knock_checks(7) as k"))[0].k;
    expect(k).toMatchObject({ days: 7, amber_m: 75, red_m: 300, max_accuracy_m: 100 });
    const b = k.closers.find((c: { closer_id: string }) => c.closer_id === BOB);
    expect(b.knocks - b0.knocks).toBe(5);
    expect([b.ok - b0.ok, b.amber - b0.amber, b.red - b0.red, b.no_gps - b0.no_gps]).toEqual([1, 2, 1, 1]);
    expect(b.flagged).toBe(b.amber + b.red);
    expect(b.with_gps).toBe(b.knocks - b.no_gps);
    expect(b.pct).toBe(Math.round((100 * b.flagged) / b.with_gps));
    expect(b.name).toBeDefined();
    // thresholds come from Settings at read time: raise the red line and the 900 m knock turns amber
    await q("update settings set knock_red_m = 1000 where id = 1");
    const k2 = (await as(ADMIN, "select knock_checks(7) as k"))[0].k;
    const b2 = k2.closers.find((c: { closer_id: string }) => c.closer_id === BOB);
    expect([b2.red - b0.red, b2.amber - b0.amber, k2.red_m]).toEqual([0, 3, 1000]);
    await q("update settings set knock_red_m = 300 where id = 1");
  });
});
