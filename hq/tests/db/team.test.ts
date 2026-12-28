/**
 * Team features: follow-ups RLS, set_site_tags, duplicate-lead merge + notifications, visits visibility.
 * Harness: Alice has A1/A2, Bob has B1, Gone (inactive) has G1, X1 is unassigned; first user is the admin.
 */
import { describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, GONE, useTestDb } from "./harness";

const h = useTestDb("team");
const as = (...a: Parameters<typeof h.as>) => h.as(...a);
const soon = new Date(Date.now() + 3600e3).toISOString();

describe("follow-ups", () => {
  it("a closer creates follow-ups for themselves on their own sites only", async () => {
    await as(ALICE, "insert into follow_ups (site_id, title, due_at, assigned_to) values ('A1', 'Call back', $1, $2)", [soon, ALICE]);
    await expect(as(ALICE, "insert into follow_ups (site_id, title, due_at, assigned_to) values ('A1', 'For Bob', $1, $2)", [soon, BOB]))
      .rejects.toThrow(/row-level security/);
    await expect(as(ALICE, "insert into follow_ups (site_id, title, due_at, assigned_to) values ('B1', 'Not mine', $1, $2)", [soon, ALICE]))
      .rejects.toThrow(/row-level security/);
    await expect(as(GONE, "insert into follow_ups (site_id, title, due_at, assigned_to) values ('G1', 'Gone', $1, $2)", [soon, GONE]))
      .rejects.toThrow(/row-level security/);
  });
  it("created_by is always the closer themselves", async () => {
    await as(ALICE, "insert into follow_ups (site_id, title, due_at, assigned_to, created_by) values ('A2', 'Spoofed', $1, $2, $3)", [soon, ALICE, ADMIN]);
    const r = await h.db.query("select created_by from follow_ups where title = 'Spoofed'");
    expect(r.rows[0].created_by).toBe(ALICE);
  });
  it("admin assigns to anyone and sees all; closers see only their own", async () => {
    await as(ADMIN, "insert into follow_ups (site_id, title, due_at, assigned_to) values ('B1', 'Bob task', $1, $2)", [soon, BOB]);
    expect((await as(ADMIN, "select title from follow_ups order by title")).map((r) => r.title)).toEqual(["Bob task", "Call back", "Spoofed"]);
    expect((await as(ALICE, "select title from follow_ups order by title")).map((r) => r.title)).toEqual(["Call back", "Spoofed"]);
    expect((await as(BOB, "select title from follow_ups")).map((r) => r.title)).toEqual(["Bob task"]);
  });
  it("a closer ticks their own off but can't reassign, move or delete", async () => {
    const r = await as(ALICE, "update follow_ups set done_at = now() where title = 'Call back' returning id");
    expect(r).toHaveLength(1);
    expect(await as(ALICE, "update follow_ups set done_at = now() where title = 'Bob task' returning id")).toEqual([]);
    await expect(as(ALICE, "update follow_ups set assigned_to = $1 where title = 'Spoofed'", [BOB])).rejects.toThrow(/only change|row-level/);
    await expect(as(ALICE, "update follow_ups set site_id = 'B1' where title = 'Spoofed'")).rejects.toThrow(/only change/);
    expect(await as(ALICE, "delete from follow_ups where title = 'Spoofed' returning id")).toEqual([]);
  });
});

describe("set_site_tags", () => {
  it("normalises: trims, lower-cases, collapses spaces, drops blanks and duplicates", async () => {
    const r = await as(ALICE, "select set_site_tags('A1', $1) as t", [["  Dog ", "Elderly   Owner", "dog", "", "landlord pack left"]]);
    expect(r[0].t).toEqual(["dog", "elderly owner", "landlord pack left"]);
    expect((await h.db.query("select tags from sites where site_id = 'A1'")).rows[0].tags).toEqual(["dog", "elderly owner", "landlord pack left"]);
  });
  it("logs the change as a note in the site's activity", async () => {
    await as(ALICE, "select set_site_tags('A1', $1)", [["dog"]]);
    const notes = (await h.db.query("select note, closer_id from activities where site_id = 'A1' and type = 'admin_note' order by id")).rows;
    expect(notes.at(-1)).toMatchObject({ note: "Tags removed: elderly owner, landlord pack left", closer_id: ALICE });
    expect(notes.at(-2).note).toMatch(/^Tags added: dog, elderly owner, landlord pack left/);
  });
  it("only on sites the caller can access; admin anywhere", async () => {
    await expect(as(ALICE, "select set_site_tags('B1', $1)", [["x"]])).rejects.toThrow(/not allowed/);
    await expect(as(GONE, "select set_site_tags('G1', $1)", [["x"]])).rejects.toThrow(/not allowed/);
    await expect(as(null, "select set_site_tags('A1', $1)", [["x"]])).rejects.toThrow(/permission denied/);
    expect((await as(ADMIN, "select set_site_tags('B1', $1) as t", [["Gate code 1234"]]))[0].t).toEqual(["gate code 1234"]);
  });
  it("validates length and count", async () => {
    await expect(as(ADMIN, "select set_site_tags('X1', $1)", [["x".repeat(41)]])).rejects.toThrow(/40 characters/);
    await expect(as(ADMIN, "select set_site_tags('X1', $1)", [Array.from({ length: 21 }, (_, i) => `t${i}`)])).rejects.toThrow(/20 tags/);
  });
  it("closers still can't edit tags directly", async () => {
    await expect(as(ALICE, "update sites set tags = '{x}' where site_id = 'A1'")).rejects.toThrow(/only change/);
  });
});

describe("duplicate leads", () => {
  it("normalises NZ phone numbers", async () => {
    const r = (await h.db.query(`select nz_phone('+64 21 123 4567') a, nz_phone('021-123 4567') b, nz_phone('0064211234567') c,
      nz_phone('21 123 4567') d, nz_phone('(09) 834 5678') e, nz_phone('123') f`)).rows[0];
    expect(r).toEqual({ a: "0211234567", b: "0211234567", c: "0211234567", d: "0211234567", e: "098345678", f: null });
  });
  it("a QR enquiry on a site with an open lead merges into it and tells the closer", async () => {
    const [first] = await as(ALICE, `insert into leads (site_id, source, name, phone, assigned_closer, status)
      values ('A2', 'door', 'Pat', '021 555 0101', $1, 'contacted') returning id`, [ALICE]);
    const r = await as(null, "select public_submit_lead('A2', 'Sam', '+64 27 999 8888', 'evenings', 'sam@x.nz') as r");
    expect(r[0].r.lead_id).toBe(first.id);
    const leads = (await h.db.query("select * from leads where site_id = 'A2'")).rows;
    expect(leads).toHaveLength(1);
    expect(leads[0].notes).toMatch(/Duplicate QR page enquiry \(same address\): Sam, \+64 27 999 8888, sam@x\.nz, best time evenings/);
    expect(leads[0].email).toBe("sam@x.nz"); // blank field filled in
    const n = await as(ALICE, "select kind, title, lead_id from notifications");
    expect(n).toEqual([{ kind: "duplicate_lead", title: "Duplicate lead: 2 Alice St", lead_id: first.id }]);
    const f = await as(ALICE, "select title, kind, due_at <= now() as due from follow_ups where kind = 'duplicate_lead'");
    expect(f).toEqual([{ title: "Duplicate lead: Sam +64 27 999 8888 at 2 Alice St", kind: "duplicate_lead", due: true }]);
    const act = (await h.db.query("select note from activities where site_id = 'A2' and type = 'admin_note'")).rows;
    expect(act.map((a) => a.note).join()).toMatch(/Duplicate lead merged/);
    expect(await as(BOB, "select id from notifications")).toEqual([]);
  });
  it("matches by phone in a different format, even with no site, and the status moves forward", async () => {
    const [k] = await h.db.query("select id from leads where site_id = 'A2'").then((r) => r.rows);
    const ins = await as(ADMIN, `insert into leads (source, name, phone, status) values ('ad', 'Pat again', '+64-21-555-0101', 'visit_booked') returning id`);
    expect(ins).toEqual([]); // merged, no new row
    const l = (await h.db.query("select status, notes from leads where id = $1", [k.id])).rows[0];
    expect(l.status).toBe("visit_booked");
    expect(l.notes).toMatch(/Duplicate ad enquiry \(same phone number\): Pat again/);
    expect((await h.db.query("select count(*)::int n from leads")).rows[0].n).toBe(1);
    expect((await as(ALICE, "select count(*)::int n from notifications"))[0].n).toBe(2);
  });
  it("won or lost leads don't count as open", async () => {
    await h.db.query("update leads set status = 'won' where site_id = 'A2'");
    const r = await as(ALICE, "insert into leads (site_id, source, name, phone, assigned_closer) values ('A2', 'door', 'New owner', '021 555 0101', $1) returning id", [ALICE]);
    expect(r).toHaveLength(1);
  });
  it("an offline retry of a merged lead doesn't merge twice, and its visit lands on the kept lead", async () => {
    const id = "20000000-0000-0000-0000-000000000001";
    const sql = "insert into leads (id, site_id, source, name, phone, assigned_closer) values ($1, 'A2', 'door', 'Kim', '022 000 1111', $2) on conflict (id) do nothing";
    await as(ALICE, sql, [id, ALICE]);
    await as(ALICE, sql, [id, ALICE]);
    const kept = (await h.db.query("select id, notes from leads where site_id = 'A2' and status <> 'won'")).rows;
    expect(kept).toHaveLength(1);
    expect(kept[0].notes.match(/Kim/g)).toHaveLength(1);
    await as(ALICE, "insert into visits (lead_id, closer_id, scheduled_at) values ($1, $2, $3)", [id, ALICE, soon]);
    expect((await h.db.query("select lead_id from visits")).rows[0].lead_id).toBe(kept[0].id);
    // Alice captured it herself: no notification about her own save
    expect((await as(ALICE, "select count(*)::int n from notifications"))[0].n).toBe(2);
  });
  it("a closer can't merge into another closer's lead on a site outside their patch", async () => {
    await as(ADMIN, "insert into leads (site_id, source, name, phone, assigned_closer) values ('B1', 'qr', 'Lee', '021 777 7777', $1)", [BOB]);
    await expect(as(ALICE, "insert into leads (site_id, source, name, phone) values ('B1', 'door', 'X', '021 777 7777')")).rejects.toThrow(/row-level security/);
  });
  it("with no closer on the lead, admins are notified", async () => {
    await as(ADMIN, "insert into leads (site_id, source, name, phone) values ('X1', 'ad', 'Ana', '09 111 2222')");
    await as(null, "select public_submit_lead('X1', 'Ana', '091112222')");
    expect((await h.db.query("select count(*)::int n from leads where site_id = 'X1'")).rows[0].n).toBe(1);
    // the admin created the first lead, the QR (anon) the duplicate -> the admin hears about it
    expect((await as(ADMIN, "select title from notifications")).map((r) => r.title)).toEqual(["Duplicate lead (no closer): 1 Nobody St"]);
  });
  it("users read and mark only their own notifications", async () => {
    expect(await as(BOB, "update notifications set read_at = now() returning id")).toEqual([]);
    expect(await as(ALICE, "update notifications set read_at = now() returning id")).toHaveLength(2);
    await expect(as(ALICE, "update notifications set title = 'x'")).rejects.toThrow(/permission denied/);
    await expect(as(ALICE, "insert into notifications (user_id, title) values ($1, 'x')", [ALICE])).rejects.toThrow(/permission denied/);
  });
});

describe("visits", () => {
  it("closers see their own visits, admin sees all", async () => {
    const [l] = (await h.db.query("select id from leads where site_id = 'B1'")).rows;
    await as(BOB, "insert into visits (lead_id, closer_id, scheduled_at) values ($1, $2, $3)", [l.id, BOB, soon]);
    expect(await as(ADMIN, "select id from visits")).toHaveLength(2);
    expect(await as(ALICE, "select id from visits")).toHaveLength(1);
    expect(await as(BOB, "select id from visits")).toHaveLength(1);
    expect(await as(GONE, "select id from visits")).toEqual([]);
    await expect(as(ALICE, "insert into visits (lead_id, closer_id, scheduled_at) values ($1, $2, $3)", [l.id, ALICE, soon])).rejects.toThrow(/row-level security/);
  });
});
