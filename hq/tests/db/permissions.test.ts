/**
 * Row Level Security tests against a real Postgres with a small Supabase stand-in (tests/db/supabase_stub.sql).
 * Needs a local Postgres: TEST_DATABASE_URL (default postgres://postgres:postgres@localhost:5432/postgres).
 * Creates and drops a throwaway database "hq_rls_test".
 */
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, GONE, useTestDb } from "./harness";

const h = useTestDb("rls");
const as = (...a: Parameters<typeof h.as>) => h.as(...a);

describe("profiles", () => {
  it("makes the first user admin and later users closers", async () => {
    const r = await h.db.query("select id, role from profiles order by email");
    expect(Object.fromEntries(r.rows.map((x) => [x.id, x.role]))).toMatchObject({ [ADMIN]: "admin", [ALICE]: "closer", [BOB]: "closer" });
  });
  it("a closer sees only their own profile and can't promote themselves", async () => {
    expect((await as(ALICE, "select id from profiles")).map((r) => r.id)).toEqual([ALICE]);
    await expect(as(ALICE, "update profiles set role = 'admin' where id = $1", [ALICE])).rejects.toThrow(/only an admin/);
    await as(ALICE, "update profiles set phone = '021 000' where id = $1", [ALICE]);
  });
});

describe("sites", () => {
  it("admin sees every site, closers only their territory", async () => {
    expect((await as(ADMIN, "select site_id from sites order by 1")).map((r) => r.site_id)).toEqual(["A1", "A2", "B1", "G1", "X1"]);
    expect((await as(ALICE, "select site_id from sites order by 1")).map((r) => r.site_id)).toEqual(["A1", "A2"]);
    expect((await as(BOB, "select site_id from sites order by 1")).map((r) => r.site_id)).toEqual(["B1"]);
  });
  it("a deactivated closer sees nothing", async () => {
    expect(await as(GONE, "select site_id from sites")).toEqual([]);
    expect(await as(GONE, "select * from settings")).toEqual([]);
  });
  it("a site assigned directly to a closer is theirs too", async () => {
    await as(ADMIN, "select bulk_update_sites(array['X1'], $1)", [{ assigned_closer: BOB }]);
    expect((await as(BOB, "select site_id from sites order by 1")).map((r) => r.site_id)).toEqual(["B1", "X1"]);
    await as(ADMIN, "select bulk_update_sites(array['X1'], $1)", [{ assigned_closer: null }]);
  });
  it("closers change only status / do-not-knock, and only on their sites", async () => {
    await as(ALICE, "update sites set do_not_knock = true where site_id = 'A2'");
    await expect(as(ALICE, "update sites set tier = 'tier2' where site_id = 'A2'")).rejects.toThrow(/only change/);
    const r = await as(ALICE, "update sites set do_not_knock = true where site_id = 'B1' returning site_id");
    expect(r).toEqual([]); // invisible -> 0 rows
    expect((await h.db.query("select do_not_knock from sites where site_id = 'B1'")).rows[0].do_not_knock).toBe(false);
  });
  it("map points and search respect RLS", async () => {
    const pts = (await as(ALICE, "select map_points() as p"))[0].p;
    expect(pts.map((p: any[]) => p[0]).sort()).toEqual(["A1", "A2"]);
    expect((await as(BOB, "select site_id from search_sites('Alice')"))).toEqual([]);
  });
  it("map points follow every change to sites (narrow copy kept in step)", async () => {
    const saved = (await h.db.query("select site_id, status, tags, assigned_closer, territory_id from sites where site_id in ('A1', 'A2')")).rows;
    await h.db.query("update sites set status = 'knocked', tags = '{hot}' where site_id = 'A1'");
    const pts = (await as(ALICE, "select map_points() as p"))[0].p;
    const a1 = pts.find((p: any[]) => p[0] === "A1");
    expect(a1[4]).toBe("knocked");
    expect(a1[23]).toEqual(["hot"]);
    // reassigning a site away from Alice hides it from her map at once
    await h.db.query("update sites set assigned_closer = null, territory_id = null where site_id = 'A2'");
    expect((await as(ALICE, "select map_points() as p"))[0].p.map((p: any[]) => p[0])).toEqual(["A1"]);
    // nobody signed in sees nothing, and the copy can't be read directly
    await expect(as(ALICE, "select * from site_points")).rejects.toThrow(/permission denied/);
    for (const r of saved) await h.db.query("update sites set status = $2, tags = $3, assigned_closer = $4, territory_id = $5 where site_id = $1", [r.site_id, r.status, r.tags, r.assigned_closer, r.territory_id]);
  });
  it("plans follow site access", async () => {
    expect(await as(ALICE, "select site_id from site_plans")).toHaveLength(1);
    expect(await as(BOB, "select site_id from site_plans")).toHaveLength(0);
  });
  it("bulk edits are admin only", async () => {
    await expect(as(ALICE, "select bulk_update_sites(array['A1'], '{\"status\":\"signed\"}')")).rejects.toThrow(/admin only/);
  });
});

describe("activities", () => {
  it("closers log on their own sites only, as themselves", async () => {
    await as(ALICE, "insert into activities (site_id, closer_id, type, note, lat, lng, gps_accuracy) values ('A1', $1, 'knocked', 'nice dog', -36.88, 174.63, 8)", [ALICE]);
    await expect(as(ALICE, "insert into activities (site_id, closer_id, type) values ('B1', $1, 'knocked')", [ALICE])).rejects.toThrow(/row-level security/);
    await expect(as(ALICE, "insert into activities (site_id, closer_id, type) values ('A1', $1, 'knocked')", [BOB])).rejects.toThrow(/row-level security/);
    await expect(as(ALICE, "insert into activities (site_id, closer_id, type) values ('A1', $1, 'admin_note')", [ALICE])).rejects.toThrow(/row-level security/);
  });
  it("an activity updates the site's status and last activity", async () => {
    const s = (await h.db.query("select status, last_activity_at from sites where site_id = 'A1'")).rows[0];
    expect(s.status).toBe("knocked");
    expect(s.last_activity_at).not.toBeNull();
  });
  it("a flyer doesn't hide a door outcome; no hawkers sets do-not-knock", async () => {
    await as(ALICE, "insert into activities (site_id, closer_id, type) values ('A1', $1, 'flyer_delivered')", [ALICE]);
    expect((await h.db.query("select status from sites where site_id = 'A1'")).rows[0].status).toBe("knocked");
    await as(BOB, "insert into activities (site_id, closer_id, type) values ('B1', $1, 'no_hawkers')", [BOB]);
    expect((await h.db.query("select do_not_knock from sites where site_id = 'B1'")).rows[0].do_not_knock).toBe(true);
  });
  it("are append-only, even for the admin and the database owner", async () => {
    await expect(as(ADMIN, "update activities set note = 'x'")).rejects.toThrow(/permission denied|append-only/);
    await expect(as(ADMIN, "delete from activities")).rejects.toThrow(/permission denied|append-only/);
    await expect(h.db.query("update activities set note = 'x'")).rejects.toThrow(/append-only/);
    await expect(h.db.query("delete from activities")).rejects.toThrow(/append-only/);
  });
  it("admin notes are admin only; each closer reads only their sites' activity", async () => {
    await as(ADMIN, "insert into activities (site_id, closer_id, type, note) values ('B1', $1, 'admin_note', 'call first')", [ADMIN]);
    expect((await as(ALICE, "select distinct site_id from activities")).map((r) => r.site_id)).toEqual(["A1"]);
    expect((await as(ADMIN, "select count(*)::int n from activities"))[0].n).toBe(4);
  });
});

describe("leads, visits, deals", () => {
  it("closers see their own leads and can't hand leads to others", async () => {
    await as(ALICE, "insert into leads (site_id, source, name, phone, assigned_closer) values ('A1', 'door', 'Pat', '021 111 2222', $1)", [ALICE]);
    await expect(as(ALICE, "insert into leads (site_id, source, name, assigned_closer) values ('A1', 'door', 'Q', $1)", [BOB])).rejects.toThrow(/row-level security/);
    await expect(as(ALICE, "insert into leads (site_id, source, name) values ('B1', 'door', 'Q')")).rejects.toThrow(/row-level security/);
    expect(await as(BOB, "select id from leads")).toEqual([]);
    expect((await h.db.query("select has_lead from sites where site_id = 'A1'")).rows[0].has_lead).toBe(true);
  });
  it("first contact is stamped when the lead leaves 'new'", async () => {
    const [l] = await as(ALICE, "update leads set status = 'contacted' returning first_contact_at");
    expect(l.first_contact_at).not.toBeNull();
  });
  it("visits: own leads only", async () => {
    const [{ id }] = await as(ALICE, "select id from leads limit 1");
    await as(ALICE, "insert into visits (lead_id, closer_id, scheduled_at) values ($1, $2, now() + interval '1 day')", [id, ALICE]);
    await expect(as(BOB, "insert into visits (lead_id, closer_id, scheduled_at) values ($1, $2, now())", [id, BOB])).rejects.toThrow(/row-level security/);
    expect(await as(BOB, "select id from visits")).toEqual([]);
  });
  it("deals: admin writes, closers read their own; commission defaults from the profile", async () => {
    await h.db.query("update profiles set commission_per_sale = 5000 where id = $1", [ALICE]);
    await as(ADMIN, "insert into deals (site_id, closer_id, product, our_fee) values ('A1', $1, '3bed', 15000)", [ALICE]);
    await expect(as(ALICE, "insert into deals (site_id, closer_id, product) values ('A1', $1, '3bed')", [ALICE])).rejects.toThrow(/row-level security/);
    const [d] = await as(ALICE, "select closer_commission, signed_at from deals");
    expect(Number(d.closer_commission)).toBe(5000);
    expect(d.signed_at).not.toBeNull();
    expect(await as(BOB, "select id from deals")).toEqual([]);
    const c = await as(ADMIN, "select name, owed from commissions() where closer_id = $1", [ALICE]);
    expect(Number(c[0].owed)).toBe(5000);
  });
  it("dashboard and settings edits are admin only", async () => {
    const [{ d }] = await as(ADMIN, "select dashboard(null, null) as d");
    expect(d.totals.knocked).toBeGreaterThan(0);
    expect(d.leaderboard.length).toBeGreaterThan(0);
    await expect(as(ALICE, "select dashboard(null, null)")).rejects.toThrow(/admin only/);
    expect(await as(ALICE, "update settings set rate = 1 returning id")).toEqual([]);
    expect((await as(ADMIN, "update settings set rate = 7.5 returning rate"))[0].rate).toBe("7.500");
  });
});

describe("public offer page (anon)", () => {
  it("can't read tables directly", async () => {
    await expect(as(null, "select * from sites")).rejects.toThrow(/permission denied/);
    await expect(as(null, "select * from leads")).rejects.toThrow(/permission denied/);
    await expect(as(null, "insert into leads (source, name) values ('qr', 'x')")).rejects.toThrow(/permission denied/);
    await expect(as(null, "select map_points()")).rejects.toThrow(/permission denied/);
  });
  it("reads one site's display fields only", async () => {
    const [{ s }] = await as(null, "select public_site('A1') as s");
    expect(s.address).toBe("1 Alice St");
    expect(s.plan).toEqual({ parcel: [] });
    expect(Object.keys(s)).not.toContain("territory_id");
    expect(Object.keys(s)).not.toContain("status");
    expect(Object.keys(s)).not.toContain("assigned_closer");
    expect(Object.keys(s.settings)).not.toContain("our_fee");
  });
  it("submitting creates one lead for the territory's closer and logs it", async () => {
    const [{ r }] = await as(null, "select public_submit_lead('B1', 'Sam', '021 555 1234', 'evenings') as r");
    expect(r.ok).toBe(true);
    const lead = (await h.db.query("select * from leads where id = $1", [r.lead_id])).rows[0];
    expect(lead).toMatchObject({ source: "qr", assigned_closer: BOB, status: "new", best_time: "evenings" });
    const act = (await h.db.query("select type from activities where site_id = 'B1' order by id desc limit 1")).rows[0];
    expect(act.type).toBe("lead");
    const [{ r: again }] = await as(null, "select public_submit_lead('B1', 'Sam', '0215551234') as r");
    expect(again.duplicate).toBe(true);
    expect((await h.db.query("select count(*)::int n from leads where site_id = 'B1'")).rows[0].n).toBe(1);
    await expect(as(null, "select public_submit_lead('B1', '', '021')")).rejects.toThrow(/required/);
  });
});

describe("territory progress", () => {
  it("counts flyered, knocked, leads per territory", async () => {
    const rows = await as(ADMIN, "select name, sites::int, flyered::int, knocked::int, leads::int, visits::int, signed::int from territory_progress()");
    const alice = rows.find((r) => r.name === "Alice patch");
    expect(alice).toMatchObject({ sites: 2, flyered: 1, knocked: 1, leads: 1, visits: 1, signed: 1 });
  });
});

describe("overdue leads", () => {
  it("count from assignment, and reassigning restarts the clock without touching created_at", async () => {
    await h.db.query("update settings set overdue_hours = 1");
    const { rows: [l] } = await h.db.query(`insert into leads (site_id, source, name, phone, assigned_closer, created_at, assigned_at)
      values ('A2', 'ad', 'Old', '0211', $1, now() - interval '3 hours', now() - interval '3 hours') returning id, created_at`, [ALICE]);
    let [{ d }] = await as(ADMIN, "select dashboard(null, null) as d");
    expect(d.overdue.map((o: any) => o.id)).toContain(l.id);
    await as(ADMIN, "update leads set assigned_closer = $1 where id = $2", [BOB, l.id]);
    [{ d }] = await as(ADMIN, "select dashboard(null, null) as d");
    expect(d.overdue.map((o: any) => o.id)).not.toContain(l.id);
    const after = (await h.db.query("select created_at from leads where id = $1", [l.id])).rows[0];
    expect(+after.created_at).toBe(+l.created_at);
  });
});

describe("costs in the SQL cost function", () => {
  it("matches the app: PIM, small-unit DC and IGC, IPA rate, single-service IGC", async () => {
    const [{ b }] = await as(ADMIN, "select cost_breakdown('3bed', false, false) as b");
    expect(Number(b.dc)).toBe(12240);
    expect(Number(b.igc)).toBe(19565.64);
    expect(Number(b.pim)).toBe(537);
    expect(Number(b.total)).toBe(277342.64);
    const [{ t }] = await as(ADMIN, "select all_in_cost('2bed', true, true) as t");
    expect(Number(t)).toBeCloseTo(190000 + 4000 + 537 + 29400 + 19565.64, 2);
    const [{ w }] = await as(ADMIN, "select cost_breakdown('3bed', false, false, 'wastewater') ->> 'igc' as w");
    expect(Number(w)).toBe(9782.82);
  });
  it("Watercare charges can't be blank", async () => {
    await expect(h.db.query("update settings set igc_small = null")).rejects.toThrow(/null/);
  });
  it("is not callable anonymously; the public page gets the tags, contact and running-cost settings", async () => {
    await expect(as(null, "select all_in_cost('3bed', false)")).rejects.toThrow(/permission/);
    const [{ s }] = await as(null, "select public_site('A1') as s");
    expect(s.ipa).toBe(false);
    expect(s.watercare_services).toBe("both");
    expect(Number(s.settings.dc_per_hue_ipa)).toBe(49000);
    expect(Number(s.settings.pim_fee)).toBe(537);
    expect(Number(s.settings.letting_fee_pct)).toBe(0);
    expect(Number(s.settings.pm_letting_fee_pct)).toBe(9.2);
    expect(Number(s.settings.run_maintenance_week)).toBe(12);
  });
});
