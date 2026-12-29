/**
 * Campaign builder: sites.last_door_at (+ site_points / map_points index 26) and create_campaign().
 * Harness: Alice has A1/A2, Bob has B1, Gone (inactive) has G1, X1 is unassigned; first user is the admin.
 * The harness territories belong to no campaign.
 */
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, GONE, useTestDb } from "./harness";

const h = useTestDb("campaigns");
const as = (...a: Parameters<typeof h.as>) => h.as(...a);
const q = async (sql: string, params: unknown[] = []) => (await h.db.query(sql, params)).rows;
const door = async (id: string) => (await q("select last_door_at from sites where site_id = $1", [id]))[0].last_door_at as Date | null;
const terrOf = async (id: string) => (await q("select t.name, t.closer_id, c.name as campaign from sites s left join territories t on t.id = s.territory_id left join campaigns c on c.id = t.campaign_id where s.site_id = $1", [id]))[0];
const terr = (name: string, site_ids: string[], closer_id: string | null = null) =>
  ({ name, colour: "#2D6CDF", polygon: { type: "Polygon", coordinates: [[[174.6, -36.9], [174.7, -36.9], [174.7, -36.8], [174.6, -36.9]]] }, closer_id, site_ids });
const create = (uid: string | null, p: Record<string, unknown>) => as(uid, "select create_campaign($1) as r", [JSON.stringify(p)]).then((r) => r[0].r);

describe("last door contact (sites.last_door_at)", () => {
  it("a flyer drop, an admin note or a public QR lead don't count as a knock", async () => {
    await as(ALICE, "insert into activities (site_id, closer_id, type) values ('A1', $1, 'flyer_delivered')", [ALICE]);
    await as(ADMIN, "insert into activities (site_id, closer_id, type, note) values ('A1', $1, 'admin_note', 'called')", [ADMIN]);
    await q("insert into activities (site_id, closer_id, type) values ('X1', null, 'lead')");
    expect(await door("A1")).toBeNull();
    expect(await door("X1")).toBeNull();
    // ...but they still move last_activity_at, which is why the filter can't use it
    expect((await q("select last_activity_at from sites where site_id = 'A1'"))[0].last_activity_at).not.toBeNull();
  });
  it("a door outcome sets it (device time when saved offline); an older offline save never moves it back", async () => {
    await as(ALICE, "insert into activities (site_id, closer_id, type, recorded_at) values ('A2', $1, 'no_answer', '2026-06-01T10:00:00Z')", [ALICE]);
    expect((await door("A2"))!.toISOString()).toBe("2026-06-01T10:00:00.000Z");
    await as(ALICE, "insert into activities (site_id, closer_id, type, recorded_at) values ('A2', $1, 'not_now', '2026-03-01T10:00:00Z')", [ALICE]);
    expect((await door("A2"))!.toISOString()).toBe("2026-06-01T10:00:00.000Z");
    await as(ALICE, "insert into activities (site_id, closer_id, type) values ('A2', $1, 'knocked')", [ALICE]);
    expect(Date.now() - +(await door("A2"))!).toBeLessThan(60_000);
    expect((await q("select status from sites where site_id = 'A2'"))[0].status).toBe("knocked"); // on_activity unchanged
  });
  it("is copied to site_points and sent by map_points() as index 26 (earlier indexes unchanged)", async () => {
    const sp = await q("select last_door_at from site_points where site_id = 'A2'");
    expect(sp[0].last_door_at).toEqual(await door("A2"));
    const pts = (await as(ADMIN, "select map_points() as p"))[0].p as unknown[][];
    const a2 = pts.find((p) => p[0] === "A2")!;
    const a1 = pts.find((p) => p[0] === "A1")!;
    expect(a2.length).toBeGreaterThanOrEqual(27);   // later migrations append indexes (27 = latest visit, migration 21)
    expect(a2[26]).toBe(Math.floor(+(await door("A2"))! / 1000));
    expect(a1[26]).toBeNull();
    expect(a2[4]).toBe("knocked");
    expect(typeof a1[14]).toBe("number"); // last_activity_at still index 14
    // closers still only get their own sites
    expect(((await as(BOB, "select map_points() as p"))[0].p as unknown[][]).map((p) => p[0])).toEqual(["B1"]);
  });
});

describe("create_campaign", () => {
  it("is admin only: closers get an error, anon can't call it", async () => {
    await expect(create(ALICE, { name: "Mine", territories: [terr("T", ["X1"])] })).rejects.toThrow(/only an admin/);
    await expect(create(null, { name: "Anon", territories: [terr("T", ["X1"])] })).rejects.toThrow(/permission denied/);
    await expect(as(ALICE, "insert into campaigns (name) values ('direct')")).rejects.toThrow(/row-level security/);
    expect(await q("select * from campaigns")).toEqual([]);
  });
  it("checks its input", async () => {
    await expect(create(ADMIN, { name: " ", territories: [terr("T", ["X1"])] })).rejects.toThrow(/name/);
    await expect(create(ADMIN, { name: "C", territories: [] })).rejects.toThrow(/at least one territory/);
    await expect(create(ADMIN, { name: "C", territories: [terr("T", ["X1"]), terr("U", ["X1"])] })).rejects.toThrow(/two territories/);
    await expect(create(ADMIN, { name: "C", territories: [terr("T", ["X1", "NOPE"])] })).rejects.toThrow(/1 site\(s\) not found/);
    await expect(create(ADMIN, { name: "C", start_date: "2027-02-01", end_date: "2027-01-01", territories: [terr("T", ["X1"])] })).rejects.toThrow(/end date/);
  });
  it("is all or nothing: a bad closer in the second territory leaves no campaign, territory or site change", async () => {
    await expect(create(ADMIN, { name: "Half", territories: [terr("Half 1", ["X1"], ALICE), terr("Half 2", ["A1"], GONE)] }))
      .rejects.toThrow(/not an active team member/);
    expect(await q("select * from campaigns")).toEqual([]);
    expect(await q("select * from territories where name like 'Half%'")).toEqual([]);
    expect((await terrOf("X1")).name).toBeNull();
    expect((await terrOf("A1")).name).toBe("Alice patch");
  });
  it("creates the campaign, its territories and closers, moves the sites, and stores the filter and sort", async () => {
    const view = (await as(ADMIN, "insert into saved_views (name, state) values ('Old no-answers', '{\"status\":\"no_answer\"}') returning id"))[0].id;
    const filter = { status: "not_now,no_answer,renting_landlord_pack", door_over: "6m", door_never: "1" };
    const r = await create(ADMIN, {
      name: "  Henderson re-knock ", tier: "tier1", area: "Henderson", end_date: null, target_sales: 4,
      filter, sort: "score:desc", view_id: view,
      territories: [terr("Henderson 1", ["X1", "A1"], BOB), terr("Henderson 2", ["B1"], ALICE)],
    });
    // A1 and B1 leave territories with no campaign: not "active campaign" overlaps, they just move
    expect(r).toMatchObject({ territories: 2, sites: 3, moved: 0, skipped: 0 });
    const c = (await q("select * from campaigns where id = $1", [r.campaign_id]))[0];
    expect(c).toMatchObject({ name: "Henderson re-knock", tier: "tier1", area: "Henderson", target_sales: 4, sort: "score:desc",
      view_id: view, view_name: "Old no-answers", overlap: null, created_by: ADMIN, end_date: null });
    expect(c.filter).toEqual(filter);
    expect(c.start_date).not.toBeNull();
    expect(await terrOf("X1")).toMatchObject({ name: "Henderson 1", closer_id: BOB, campaign: "Henderson re-knock" });
    expect(await terrOf("A1")).toMatchObject({ name: "Henderson 1", closer_id: BOB });
    expect(await terrOf("B1")).toMatchObject({ name: "Henderson 2", closer_id: ALICE });
    expect((await terrOf("A2")).name).toBe("Alice patch"); // not in the campaign: untouched
    // site_points follows (the map shows the new territories)
    expect((await q("select t.name from site_points p join territories t on t.id = p.territory_id where p.site_id = 'X1'"))[0].name).toBe("Henderson 1");
  });
  it("RLS: closers see the sites of the territory they were given, and can read the campaign (its sort for routes)", async () => {
    expect((await as(BOB, "select site_id from sites order by site_id")).map((r) => r.site_id)).toEqual(["A1", "X1"]);
    expect((await as(ALICE, "select site_id from sites order by site_id")).map((r) => r.site_id)).toEqual(["A2", "B1"]);
    expect((await as(BOB, "select name, sort from campaigns"))).toEqual([{ name: "Henderson re-knock", sort: "score:desc" }]);
    await expect(as(BOB, "update campaigns set sort = 'net:desc' returning id")).resolves.toEqual([]);
    await expect(as(null, "select 1 from campaigns")).rejects.toThrow(/permission denied/);
  });
  it("sites already in an active campaign: refuses without a choice, skip leaves them, move takes them", async () => {
    const two = [terr("Second 1", ["X1", "A2"], ALICE)];
    await expect(create(ADMIN, { name: "Second", territories: two })).rejects.toThrow(/1 site\(s\) are already in an active campaign/);
    expect(await q("select * from campaigns where name = 'Second'")).toEqual([]);

    const s = await create(ADMIN, { name: "Second", overlap: "skip", territories: two });
    expect(s).toMatchObject({ territories: 1, sites: 1, moved: 0, skipped: 1 });
    expect((await terrOf("X1")).name).toBe("Henderson 1");
    expect((await terrOf("A2")).name).toBe("Second 1");
    expect((await q("select overlap from campaigns where name = 'Second'"))[0].overlap).toBe("skip");

    const m = await create(ADMIN, { name: "Third", overlap: "move", territories: [terr("Third 1", ["X1", "B1"])] });
    expect(m).toMatchObject({ sites: 2, moved: 2, skipped: 0 });
    expect(await terrOf("X1")).toMatchObject({ name: "Third 1", closer_id: null, campaign: "Third" });
  });
  it("a campaign that has ended doesn't hold its sites", async () => {
    await q("update campaigns set end_date = current_date - 1 where name = 'Third'");
    const r = await create(ADMIN, { name: "Fourth", territories: [terr("Fourth 1", ["X1"])] });
    expect(r).toMatchObject({ sites: 1, moved: 0, skipped: 0 });
    expect((await terrOf("X1")).campaign).toBe("Fourth");
  });
});
