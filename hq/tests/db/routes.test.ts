/**
 * Route automation (migration 20): settings defaults, admin-only route fields, create_route idempotency, visits marking
 * stops, route RLS, route_facts re-knock ownership, closer_days, briefing claims.
 * Harness: Alice has A1/A2, Bob has B1, Gone (inactive) has G1, X1 is unassigned; first user is the admin.
 * h.db is the server (no signed-in user, like the service role); h.as(uid, ...) is a signed-in user.
 */
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, useTestDb } from "./harness";

const h = useTestDb("routes");
const as = (...a: Parameters<typeof h.as>) => h.as(...a);
const q = async (sql: string, p: unknown[] = []) => (await h.db.query(sql, p)).rows;
const TODAY = "(now() at time zone 'Pacific/Auckland')::date";
const stops = (ids: string[]) => JSON.stringify(ids.map((site_id, i) => ({ site_id, position: i + 1, reason: "new", reason_detail: "New" })));

describe("settings and profiles", () => {
  it("defaults: route size 50, re-knock intervals, Auto, flag and briefing settings", async () => {
    const [s] = await q("select * from settings where id = 1");
    expect(s).toMatchObject({ closer_route_size: 50, reknock_no_answer_days: 3, reknock_no_answer_max: 3, reknock_not_now_months: 6,
      reknock_renting_days: 30, route_auto_days: 7, route_auto_min: 30, route_auto_max: 80, perf_flag_days: 3,
      briefing_enabled: true, briefing_time: "07:00", briefing_days: [1, 2, 3, 4, 5] });
    expect(Number(s.route_auto_uplift_pct)).toBe(20);
    expect(Number(s.perf_flag_pct)).toBe(50);
    await expect(q("update settings set briefing_time = '7am'")).rejects.toThrow(/check/);
    await expect(q("update settings set briefing_days = '{0,8}'")).rejects.toThrow(/check/);
  });
  it("route size, Auto and briefing switch are admin-only", async () => {
    const [p] = await q("select route_size, route_auto, briefing_enabled from profiles where id = $1", [ALICE]);
    expect(p).toEqual({ route_size: null, route_auto: false, briefing_enabled: true });
    await expect(as(ALICE, "update profiles set route_size = 10 where id = $1", [ALICE])).rejects.toThrow(/only an admin/);
    await expect(as(ALICE, "update profiles set route_auto = true where id = $1", [ALICE])).rejects.toThrow(/only an admin/);
    await expect(as(ALICE, "update profiles set briefing_enabled = false where id = $1", [ALICE])).rejects.toThrow(/only an admin/);
    await as(ALICE, "update profiles set name = 'Alice A' where id = $1", [ALICE]);
    await as(ADMIN, "update profiles set route_size = 40, briefing_enabled = false where id = $1", [BOB]);
    expect((await q("select route_size, briefing_enabled from profiles where id = $1", [BOB]))[0]).toEqual({ route_size: 40, briefing_enabled: false });
    await expect(as(ADMIN, "update profiles set route_size = 0 where id = $1", [BOB])).rejects.toThrow(/check/);
  });
});

describe("routes", () => {
  it("create_route is server-only and idempotent per closer per day", async () => {
    await expect(as(ALICE, `select create_route($1, ${TODAY}, 50, 'x', $2::jsonb)`, [ALICE, stops(["A1"])])).rejects.toThrow(/permission denied/);
    const [a] = await q(`select create_route($1, ${TODAY}, 50, 'Default from Settings', $2::jsonb) as id`, [ALICE, stops(["A2", "A1", "nope"])]);
    const [b] = await q(`select create_route($1, ${TODAY}, 10, 'other', $2::jsonb) as id`, [ALICE, stops(["X1"])]);
    expect(b.id).toBe(a.id);
    const rows = await q("select site_id, position from route_stops where route_id = $1 order by position", [a.id]);
    expect(rows).toEqual([{ site_id: "A2", position: 1 }, { site_id: "A1", position: 2 }]); // unknown site dropped
    expect((await q("select size, size_note from routes where id = $1", [a.id]))[0]).toEqual({ size: 50, size_note: "Default from Settings" });
  });
  it("one closer per site per day: a site on Alice's route is skipped on Bob's", async () => {
    const [b] = await q(`select create_route($1, ${TODAY}, 50, '', $2::jsonb) as id`, [BOB, stops(["A1", "B1"])]);
    expect((await q("select site_id, position from route_stops where route_id = $1", [b.id]))).toEqual([{ site_id: "B1", position: 1 }]);
  });
  it("a door outcome marks the closer's stop visited (flyers and other closers don't)", async () => {
    await as(ALICE, "insert into activities (site_id, closer_id, type) values ('A2', $1, 'flyer_delivered')", [ALICE]);
    expect((await q("select visited_at from route_stops where site_id = 'A2'"))[0].visited_at).toBeNull();
    await as(ALICE, "insert into activities (site_id, closer_id, type) values ('A2', $1, 'no_answer')", [ALICE]);
    expect((await q("select visited_at from route_stops where site_id = 'A2'"))[0].visited_at).not.toBeNull();
    expect((await q("select visited_at from route_stops where site_id = 'A1'"))[0].visited_at).toBeNull();
  });
  it("RLS: closers read only their own routes, admins all; nobody writes them directly", async () => {
    expect((await as(ALICE, "select closer_id from routes")).map((r) => r.closer_id)).toEqual([ALICE]);
    expect((await as(ALICE, "select site_id from route_stops order by site_id")).map((r) => r.site_id)).toEqual(["A1", "A2"]);
    expect((await as(BOB, "select site_id from route_stops")).map((r) => r.site_id)).toEqual(["B1"]);
    expect(await as(ADMIN, "select id from routes")).toHaveLength(2);
    await expect(as(ALICE, "update route_stops set visited_at = now() where site_id = 'A1'")).rejects.toThrow(/permission denied/);
    await expect(as(ALICE, `insert into routes (closer_id, route_date, size) values ($1, ${TODAY} + 1, 5)`, [ALICE])).rejects.toThrow(/permission denied/);
    await expect(as(ADMIN, "delete from routes")).rejects.toThrow(/permission denied/);
    await expect(as(null, "select id from routes")).rejects.toThrow(/permission denied/);
  });
});

describe("route_facts", () => {
  it("server only", async () => {
    await expect(as(ALICE, `select route_facts($1, ${TODAY})`, [ALICE])).rejects.toThrow(/permission denied/);
  });
  it("yesterday's route with each stop's state, knockable sites and re-knock facts", async () => {
    const [f] = await q(`select route_facts($1, ${TODAY} + 1) as f`, [ALICE]);
    const facts = f.f;
    expect(facts.closer).toMatchObject({ id: ALICE, active: true, route_auto: false });
    expect(facts.prev.stops.map((s: { site_id: string; visited: boolean; knocked_since: boolean }) => [s.site_id, s.visited, s.knocked_since]))
      .toEqual([["A2", true, true], ["A1", false, false]]);
    const a2 = facts.sites.find((s: { site_id: string }) => s.site_id === "A2");
    expect(a2).toMatchObject({ status: "no_answer", last_type: "no_answer", last_closer: ALICE, no_answer_streak: 1 });
    expect(facts.sites.map((s: { site_id: string }) => s.site_id).sort()).toEqual(["A1", "A2"]);
    expect(facts.taken).toEqual([]);   // tomorrow nobody else has a route yet
    expect(facts.doors).toEqual([{ day: expect.any(String), doors: 1 }]);
  });
  it("counts no-answers since the last other door outcome", async () => {
    await q("insert into activities (site_id, closer_id, type) values ('A2', $1, 'no_answer')", [ALICE]);
    let a2 = (await q(`select route_facts($1, ${TODAY} + 1) as f`, [ALICE]))[0].f.sites.find((s: { site_id: string }) => s.site_id === "A2");
    expect(a2.no_answer_streak).toBe(2);
    await q("insert into activities (site_id, closer_id, type) values ('A2', $1, 'knocked'), ('A2', $1, 'no_answer')", [ALICE]);
    a2 = (await q(`select route_facts($1, ${TODAY} + 1) as f`, [ALICE]))[0].f.sites.find((s: { site_id: string }) => s.site_id === "A2");
    expect(a2.no_answer_streak).toBe(1);
  });
  it("a re-knock goes to whoever recorded it, or the site's closer if they can't see it any more", async () => {
    // Bob recorded "not now" on X1 while it was assigned to him; then X1 moved to Alice
    await q("update sites set assigned_closer = $1 where site_id = 'X1'", [BOB]);
    await q("insert into activities (site_id, closer_id, type) values ('X1', $1, 'not_now')", [BOB]);
    const ids = async (who: string) => ((await q(`select route_facts($1, ${TODAY} + 1) as f`, [who]))[0].f.sites as { site_id: string }[]).map((s) => s.site_id).sort();
    expect(await ids(BOB)).toContain("X1");
    await q("update sites set assigned_closer = $1 where site_id = 'X1'", [ALICE]);
    expect(await ids(BOB)).not.toContain("X1");
    expect(await ids(ALICE)).toContain("X1");
    // never: not interested / no hawkers / do not knock
    await q("insert into activities (site_id, closer_id, type) values ('X1', $1, 'no_hawkers')", [ALICE]);
    expect(await ids(ALICE)).not.toContain("X1");
  });
});

describe("route_facts campaigns", () => {
  it("lists the closer's territories' campaign sorts (migration 19) and each site's territory", async () => {
    const [c] = await q("insert into campaigns (name, sort) values ('Henderson Jan', 'm2:desc') returning id");
    await q("update territories set campaign_id = $1 where closer_id = $2", [c.id, ALICE]);
    const f = (await q(`select route_facts($1, ${TODAY} + 1) as f`, [ALICE]))[0].f;
    expect(f.campaigns).toEqual([{ territory_id: "10000000-0000-0000-0000-000000000001", campaign_id: c.id, name: "Henderson Jan", sort: "m2:desc" }]);
    expect(f.sites.find((s: { site_id: string }) => s.site_id === "A1").territory_id).toBe("10000000-0000-0000-0000-000000000001");
    expect((await q(`select route_facts($1, ${TODAY} + 1) as f`, [BOB]))[0].f.campaigns).toEqual([]);
  });
});

describe("closer_days", () => {
  it("admin sees stops, visited and doors per closer per day; closers see nothing", async () => {
    const rows = await as(ADMIN, `select * from closer_days(${TODAY} - 7, ${TODAY})`);
    const alice = rows.find((r) => r.closer_id === ALICE);
    expect(alice).toMatchObject({ stops: 2, visited: 1 });
    expect(alice.doors).toBeGreaterThanOrEqual(1);
    expect(await as(ALICE, `select * from closer_days(${TODAY} - 7, ${TODAY})`)).toEqual([]);
    await expect(as(null, `select * from closer_days(${TODAY} - 7, ${TODAY})`)).rejects.toThrow(/permission denied/);
  });
});

describe("briefings", () => {
  it("at most one email per recipient per day; a preview can still go live later that day", async () => {
    await expect(as(ADMIN, `select claim_briefing(${TODAY}, $1, 'closer', false)`, [ALICE])).rejects.toThrow(/permission denied/);
    const claim = async (live: boolean, force = false) => (await q(`select claim_briefing(${TODAY}, $1, 'closer', $2, $3) as id`, [ALICE, live, force]))[0].id;
    const id = await claim(false);
    expect(id).toBeTruthy();
    await q("update briefings set status = 'preview' where id = $1", [id]);
    expect(await claim(false)).toBeNull();          // preview already made today
    expect(await claim(false, true)).toBe(id);      // "Generate now" rebuilds today's preview
    await q("update briefings set status = 'preview' where id = $1", [id]);
    expect(await claim(true)).toBe(id);             // live: send the one that was only previewed
    await q("update briefings set status = 'sent' where id = $1", [id]);
    expect(await claim(true)).toBeNull();
    expect(await claim(true, true)).toBeNull();     // never twice
  });
  it("failed sends retry up to 3 attempts", async () => {
    const claim = async () => (await q(`select claim_briefing(${TODAY}, $1, 'admin', true) as id`, [ADMIN]))[0].id;
    for (let i = 0; i < 3; i++) { expect(await claim()).toBeTruthy(); await q("update briefings set status = 'failed' where kind = 'admin'"); }
    expect(await claim()).toBeNull();
  });
  it("admins read the log; closers don't", async () => {
    expect((await as(ADMIN, "select id from briefings")).length).toBe(2);
    expect(await as(ALICE, "select id from briefings")).toEqual([]);
    await expect(as(ADMIN, "update briefings set status = 'sent'")).rejects.toThrow(/permission denied/);
  });
});
