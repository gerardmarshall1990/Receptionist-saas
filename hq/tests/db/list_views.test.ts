/**
 * LIST task: site_addresses(), site_lead_stats() and saved_views RLS (migrations 08 + 09).
 * Run: npx vitest run -c vitest.db.config.ts
 */
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, useTestDb } from "./harness";

const h = useTestDb("list");
const as = (...a: Parameters<typeof h.as>) => h.as(...a);
const byId = (rows: any[][]) => Object.fromEntries(rows.map((r) => [r[0], r.slice(1)]));

describe("site_addresses", () => {
  it("returns a short address per visible site, following RLS", async () => {
    await h.db.query("update sites set address = '1 Alice St, Henderson, Auckland 0612' where site_id = 'A1'");
    const all = (await as(ADMIN, "select site_addresses() as a"))[0].a;
    expect(all).toHaveLength(5);
    expect(byId(all).A1).toEqual(["1 Alice St, Henderson"]);
    const alice = (await as(ALICE, "select site_addresses() as a"))[0].a;
    expect(alice.map((r: any[]) => r[0]).sort()).toEqual(["A1", "A2"]);
  });
  it("anon can't call it", async () => {
    await expect(as(null, "select site_addresses()")).rejects.toThrow(/permission denied/);
    await expect(as(null, "select site_lead_stats()")).rejects.toThrow(/permission denied/);
  });
});

describe("site_lead_stats", () => {
  it("lead sources and counts, visits, signed and knocked per site", async () => {
    // a lost lead then a new one on the same site (an open duplicate would be merged by the lead dedupe trigger)
    await h.db.query("insert into leads (site_id, source, name, status, assigned_closer) values ('A1', 'door', 'D', 'lost', $1)", [ALICE]);
    const { rows: [l1] } = await h.db.query("insert into leads (site_id, source, name, assigned_closer) values ('A1', 'qr', 'Q', $1) returning id", [ALICE]);
    await h.db.query("insert into visits (lead_id, closer_id, scheduled_at) values ($1, $2, now())", [l1.id, ALICE]);
    await h.db.query("insert into leads (site_id, source, name) values ('B1', 'referral', 'R')");
    // knocks: a closer's door outcome counts; a flyer drop, an admin note or a QR submission (no closer) doesn't
    await h.db.query("insert into activities (site_id, closer_id, type) values ('A2', $1, 'no_answer')", [ALICE]);
    await h.db.query("insert into activities (site_id, closer_id, type) values ('B1', $1, 'flyer_delivered'), ('X1', $2, 'admin_note')", [BOB, ADMIN]);
    await h.db.query("insert into activities (site_id, closer_id, type) values ('G1', null, 'lead')");
    await h.db.query("insert into deals (site_id, closer_id, product, stage) values ('A2', $1, '3bed', 'signed'), ('X1', $1, '2bed', 'cancelled')", [ALICE]);

    const s = byId((await as(ADMIN, "select site_lead_stats() as s"))[0].s);
    expect(s.A1).toEqual([["door", "qr"], 2, 1, false, false]);
    expect(s.A2).toEqual([[], 0, 0, true, true]);
    expect(s.B1).toEqual([["referral"], 1, 0, false, false]);
    expect(s.X1).toBeUndefined(); // only a cancelled deal and an admin note
    expect(s.G1).toBeUndefined(); // QR submission only
  });
  it("respects RLS: a closer sees only their own sites' facts", async () => {
    const s = byId((await as(BOB, "select site_lead_stats() as s"))[0].s);
    expect(Object.keys(s)).toEqual(["B1"]);
  });
});

describe("saved_views", () => {
  const insert = (uid: string, name: string, shared: boolean) =>
    as(uid, "insert into saved_views (name, shared, state) values ($1, $2, $3) returning id", [name, shared, { tier: "1", view: "list" }]);

  it("personal views are visible only to their owner; shared ones to everyone active", async () => {
    const [{ id: mine }] = await insert(ALICE, "Alice private", false);
    await insert(ADMIN, "Team T1", true);
    await insert(ADMIN, "Admin private", false);
    const names = async (uid: string) => (await as(uid, "select name from saved_views order by name")).map((r) => r.name);
    expect(await names(ALICE)).toEqual(["Alice private", "Team T1"]);
    expect(await names(BOB)).toEqual(["Team T1"]);
    expect(await names(ADMIN)).toEqual(["Admin private", "Team T1"]); // admins don't see others' personal views either
    expect((await as(ALICE, "select state from saved_views where id = $1", [mine]))[0].state).toEqual({ tier: "1", view: "list" });
  });
  it("a closer can't share a view, on insert or by update", async () => {
    await expect(insert(BOB, "Bob shared", true)).rejects.toThrow(/row-level security/);
    const [{ id }] = await insert(BOB, "Bob own", false);
    await expect(as(BOB, "update saved_views set shared = true where id = $1", [id])).rejects.toThrow(/only an admin can share/);
    await expect(as(BOB, "update saved_views set owner = $2 where id = $1", [id, ALICE])).rejects.toThrow();
  });
  it("owners rename and delete their own views; others can't touch them", async () => {
    const [{ id }] = await insert(ALICE, "Rename me", false);
    expect(await as(ALICE, "update saved_views set name = 'Renamed' where id = $1 returning name", [id])).toEqual([{ name: "Renamed" }]);
    expect(await as(BOB, "update saved_views set name = 'Hijack' where id = $1 returning name", [id])).toEqual([]);
    const shared = (await as(BOB, "select id from saved_views where name = 'Team T1'"))[0].id;
    expect(await as(BOB, "update saved_views set name = 'Hijack' where id = $1 returning id", [shared])).toEqual([]);
    expect(await as(BOB, "delete from saved_views where id = $1 returning id", [shared])).toEqual([]);
    expect(await as(ALICE, "delete from saved_views where id = $1 returning id", [id])).toEqual([{ id }]);
  });
  it("an admin can share their own view later", async () => {
    const [{ id }] = await insert(ADMIN, "Later", false);
    expect(await as(ADMIN, "update saved_views set shared = true where id = $1 returning shared", [id])).toEqual([{ shared: true }]);
    expect((await as(BOB, "select name from saved_views where id = $1", [id]))).toEqual([{ name: "Later" }]);
  });
});
