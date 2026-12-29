/**
 * Migration 22: the outbox triggers (lead alerts, AlphaCall webhook, visit confirmations/reminders), idempotency,
 * rescheduling, RLS on messages, not-interested reasons, offer logging, public holidays and the cooling-off block.
 * Harness: Alice has A1/A2, Bob has B1, Gone (inactive) has G1, X1 is unassigned; first user is the admin.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { ADMIN, ALICE, BOB, useTestDb } from "./harness";
import { addWorkingDays, nzHolidays } from "../../lib/holidays";
import { nzToday } from "../../lib/calendar";

const h = useTestDb("msgs");
const q = async (sql: string, p: unknown[] = []) => (await h.db.query(sql, p)).rows;
const msgs = (where: string, p: unknown[] = []) =>
  q(`select kind, channel, recipient_type, recipient_id, to_address, status, error, send_after from messages where ${where} order by kind, channel, recipient_type`, p);
const inHours = (n: number) => new Date(Date.now() + n * 3600e3).toISOString();

beforeAll(async () => {
  await q("update profiles set phone = '021 555 0101', name = 'Alice Smith' where id = $1", [ALICE]);
  await q("update profiles set phone = '09 555 0101' where id = $1", [ADMIN]);   // a landline: no texts
  // sites of their own, so these leads aren't merged into earlier open leads on the same site
  for (const id of ["M1", "M2", "M3", "M4"])
    await q("insert into sites (site_id, address, suburb, tier, lat, lon, territory_id) values ($1, $1 || ' Test St', 'Ranui', 'tier1', -36.86, 174.6, '10000000-0000-0000-0000-000000000001')", [id]);
});

describe("speed to lead", () => {
  it("a new lead texts and emails its closer", async () => {
    await h.as(ADMIN, "insert into leads (id, site_id, source, name, phone, assigned_closer) values ('20000000-0000-0000-0000-000000000001', 'A1', 'ad', 'Mere', '021 111 2222', $1)", [ALICE]);
    const m = await msgs("lead_id = '20000000-0000-0000-0000-000000000001'");
    expect(m.map((x) => [x.kind, x.channel, x.recipient_type, x.recipient_id, x.status])).toEqual([
      ["lead_alert", "email", "closer", ALICE, "queued"], ["lead_alert", "sms", "closer", ALICE, "queued"]]);
    expect(m.find((x) => x.channel === "sms").to_address).toBe("021 555 0101");
    expect(m.find((x) => x.channel === "email").to_address).toBe("alice@x.nz");
  });
  it("a lead with no closer goes to the admins; no mobile = text skipped with the reason", async () => {
    await h.as(ADMIN, "insert into leads (id, site_id, source, name) values ('20000000-0000-0000-0000-000000000002', 'X1', 'referral', 'Hemi')");
    const m = await msgs("lead_id = '20000000-0000-0000-0000-000000000002'");
    expect(m.map((x) => [x.channel, x.recipient_type, x.recipient_id, x.status])).toEqual([["email", "admin", ADMIN, "queued"], ["sms", "admin", ADMIN, "skipped"]]);
    expect(m[1].error).toMatch(/No mobile number/);
  });
  it("assigning the lead later alerts the new closer once", async () => {
    await h.as(ADMIN, "update leads set assigned_closer = $1 where id = '20000000-0000-0000-0000-000000000002'", [BOB]);
    await h.as(ADMIN, "update leads set notes = 'x' where id = '20000000-0000-0000-0000-000000000002'");
    const m = await msgs("lead_id = '20000000-0000-0000-0000-000000000002' and recipient_id = $1", [BOB]);
    expect(m.map((x) => [x.channel, x.status])).toEqual([["email", "queued"], ["sms", "skipped"]]);
  });
  it("a duplicate merged into an open lead sends nothing new", async () => {
    const before = (await q("select count(*)::int n from messages"))[0].n;
    await h.as(ADMIN, "insert into leads (site_id, source, name, phone) values ('A1', 'qr', 'Mere again', '021 111 2222')");
    expect((await q("select count(*)::int n from messages"))[0].n).toBe(before);
  });
  it("QR leads call the AlphaCall webhook only when its URL is set", async () => {
    const r1 = (await h.as(null, "select public_submit_lead('B1', 'Tama', '022 333 4444', 'evenings') as r"))[0].r;
    expect(await msgs("lead_id = $1 and channel = 'webhook'", [r1.lead_id])).toEqual([]);
    await q("update settings set alphacall_webhook_url = 'https://hooks.example.nz/alphacall' where id = 1");
    const r2 = (await h.as(null, "select public_submit_lead('A2', 'Rua', '027 444 5555') as r"))[0].r;
    const m = await msgs("lead_id = $1", [r2.lead_id]);
    expect(m.map((x) => [x.kind, x.channel, x.to_address])).toContainEqual(["webhook", "webhook", "https://hooks.example.nz/alphacall"]);
    expect(m.filter((x) => x.kind === "lead_alert").map((x) => x.recipient_id)).toEqual([ALICE, ALICE]);
    await expect(q("update settings set alphacall_webhook_url = 'http://insecure' where id = 1")).rejects.toThrow(/check/);
  });
  it("a blank template switches that message off", async () => {
    await q("update settings set tpl_lead_alert_sms = '' where id = 1");
    await h.as(ADMIN, "insert into leads (id, site_id, source, name, assigned_closer) values ('20000000-0000-0000-0000-000000000003', 'M1', 'ad', 'Off', $1)", [ALICE]);
    expect((await msgs("lead_id = '20000000-0000-0000-0000-000000000003'")).map((x) => x.channel)).toEqual(["email"]);
    await q("update settings set tpl_lead_alert_sms = 'New lead {name}' where id = 1");
  });
});

describe("visit confirmations and reminders", () => {
  const L = "20000000-0000-0000-0000-000000000010", V = "30000000-0000-0000-0000-000000000001";
  it("only on the contact details the homeowner gave", async () => {
    await q("insert into leads (id, site_id, source, name, phone, email, assigned_closer) values ($1, 'M4', 'door', 'Aroha', '027 123 4567', 'aroha@example.nz', $2)", [L, ALICE]);
    await q("insert into leads (id, site_id, source, name, phone, assigned_closer) values ('20000000-0000-0000-0000-000000000011', 'M2', 'door', 'Landline only', '09 836 1234', $1)", [BOB]);
    await q("insert into leads (id, site_id, source, name, email, assigned_closer) values ('20000000-0000-0000-0000-000000000012', 'M3', 'door', 'Email only', 'e@example.nz', $1)", [BOB]);
    await h.as(ALICE, "insert into visits (id, lead_id, closer_id, scheduled_at) values ($1, $2, $3, $4)", [V, L, ALICE, inHours(72)]);
    await q("insert into visits (id, lead_id, closer_id, scheduled_at) values ('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000011', $1, $2)", [BOB, inHours(72)]);
    await q("insert into visits (id, lead_id, closer_id, scheduled_at) values ('30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000012', $1, $2)", [BOB, inHours(72)]);
    const m = await msgs("visit_id = $1", [V]);
    expect(m.map((x) => [x.kind, x.channel, x.recipient_type, x.status])).toEqual([
      ["visit_confirm", "email", "homeowner", "queued"], ["visit_confirm", "sms", "homeowner", "queued"],
      ["visit_reminder", "email", "homeowner", "queued"], ["visit_reminder", "sms", "homeowner", "queued"]]);
    const rem = m.find((x) => x.kind === "visit_reminder");
    expect(Math.abs(Date.parse(rem.send_after) - (Date.now() + 48 * 3600e3))).toBeLessThan(60e3);
    expect(await msgs("visit_id = '30000000-0000-0000-0000-000000000002'")).toEqual([]);
    expect((await msgs("visit_id = '30000000-0000-0000-0000-000000000003'")).map((x) => x.channel)).toEqual(["email", "email"]);
  });
  it("is idempotent: a retried offline save or a repeated event adds nothing", async () => {
    const n = (await q("select count(*)::int n from messages where visit_id = $1", [V]))[0].n;
    await h.as(ALICE, "insert into visits (id, lead_id, closer_id, scheduled_at) values ($1, $2, $3, $4) on conflict (id) do nothing", [V, L, ALICE, inHours(72)]);
    const again = await q(`select queue_message(event_key, kind, channel, recipient_type, recipient_id, to_address, template, 'queued', null, now(),
      lead_id, visit_id, site_id, closer_id) as fresh from messages where visit_id = $1`, [V]);
    expect(again.every((r) => r.fresh === false)).toBe(true);
    expect((await q("select count(*)::int n from messages where visit_id = $1", [V]))[0].n).toBe(n);
  });
  it("moving the visit cancels the old messages and queues new ones", async () => {
    await h.as(ALICE, "update visits set scheduled_at = $1 where id = $2", [inHours(96), V]);
    const all = await q("select kind, status, error from messages where visit_id = $1 order by created_at, kind", [V]);
    expect(all.filter((x) => x.status === "cancelled")).toHaveLength(4);
    expect(all.find((x) => x.status === "cancelled").error).toMatch(/^Visit moved to /);
    expect(all.filter((x) => x.status === "queued")).toHaveLength(4);
  });
  it("an outcome cancels the reminder; deleting the visit cancels the rest", async () => {
    await h.as(ALICE, "update visits set outcome = 'Not proceeding' where id = $1", [V]);
    const r = await q("select kind, status from messages where visit_id = $1 and status = 'queued'", [V]);
    expect(r.map((x) => x.kind)).toEqual(["visit_confirm", "visit_confirm"]);
    await q("delete from visits where id = $1", [V]);
    expect((await q("select count(*)::int n from messages where status = 'queued' and meta->>'scheduled_at' is not null and lead_id = $1", [L]))[0].n).toBe(0);
  });
  it("a visit less than 24 h away gets no reminder (logged as skipped); a past visit gets nothing", async () => {
    await q("insert into visits (id, lead_id, closer_id, scheduled_at) values ('30000000-0000-0000-0000-000000000004', $1, $2, $3)", [L, ALICE, inHours(5)]);
    const m = await msgs("visit_id = '30000000-0000-0000-0000-000000000004'");
    expect(m.filter((x) => x.kind === "visit_reminder").map((x) => x.status)).toEqual(["skipped", "skipped"]);
    expect(m.filter((x) => x.kind === "visit_confirm").map((x) => x.status)).toEqual(["queued", "queued"]);
    await q("insert into visits (id, lead_id, closer_id, scheduled_at) values ('30000000-0000-0000-0000-000000000005', $1, $2, $3)", [L, ALICE, inHours(-5)]);
    expect(await msgs("visit_id = '30000000-0000-0000-0000-000000000005'")).toEqual([]);
  });
  it("claim_messages hands out only what's due, once, and only to the server", async () => {
    await expect(h.as(ADMIN, "select * from claim_messages(10)")).rejects.toThrow(/server only|permission/);
    const due = await q("select id, kind, attempts, status from claim_messages(500)");
    expect(due.length).toBeGreaterThan(0);
    expect(due.every((x) => x.status === "sending" && x.kind !== "visit_reminder")).toBe(true);
    expect(await q("select id from claim_messages(500)")).toEqual([]);
  });
});

describe("messages RLS", () => {
  it("admins see everything, closers only messages about their own work, nobody writes", async () => {
    const all = (await q("select count(*)::int n from messages"))[0].n;
    expect((await h.as(ADMIN, "select count(*)::int n from messages"))[0].n).toBe(all);
    const alice = await h.as(ALICE, "select distinct closer_id from messages");
    expect(alice.map((x) => x.closer_id)).toEqual([ALICE]);
    expect((await h.as(BOB, "select closer_id from messages")).every((x) => x.closer_id === BOB)).toBe(true);
    await expect(h.as(null, "select * from messages")).rejects.toThrow(/permission/);
    await expect(h.as(ALICE, "insert into messages (event_key, kind, channel, recipient_type) values ('x', 'offer', 'sms', 'homeowner')")).rejects.toThrow(/permission/);
    await expect(h.as(ADMIN, "update messages set status = 'sent'")).rejects.toThrow(/permission/);
  });
});

describe("not-interested reasons and offer logging", () => {
  it("stores the reason; Other needs a note; only on not interested", async () => {
    await h.as(ALICE, "insert into activities (site_id, closer_id, type, reason) values ('A1', $1, 'not_interested', 'price')", [ALICE]);
    await expect(h.as(ALICE, "insert into activities (site_id, closer_id, type, reason) values ('A1', $1, 'not_interested', 'other')", [ALICE])).rejects.toThrow(/other_note/);
    await h.as(ALICE, "insert into activities (site_id, closer_id, type, reason, note) values ('A2', $1, 'not_interested', 'other', 'Selling soon')", [ALICE]);
    await expect(h.as(ALICE, "insert into activities (site_id, closer_id, type, reason) values ('A1', $1, 'no_answer', 'price')", [ALICE])).rejects.toThrow(/reason_type/);
    await expect(h.as(ALICE, "insert into activities (site_id, closer_id, type, reason) values ('A1', $1, 'not_interested', 'grumpy')", [ALICE])).rejects.toThrow(/reason_check/);
  });
  it("breakdown by reason, suburb and closer for admins only", async () => {
    const from = new Date(Date.now() - 86400e3).toISOString(), to = new Date(Date.now() + 86400e3).toISOString();
    const r = await h.as(ADMIN, "select reason, suburb, closer_id, n from not_interested_breakdown($1, $2) order by reason", [from, to]);
    expect(r).toEqual([{ reason: "other", suburb: "Henderson", closer_id: ALICE, n: 1 }, { reason: "price", suburb: "Henderson", closer_id: ALICE, n: 1 }]);
    expect(await h.as(ALICE, "select * from not_interested_breakdown($1, $2)", [from, to])).toEqual([]);
  });
  it("an offer send is logged as a note and doesn't change the site's status", async () => {
    await h.as(BOB, "insert into activities (site_id, closer_id, type) values ('B1', $1, 'not_now')", [BOB]);
    // /api/offer/send writes with the service role, as the closer, type admin_note
    await q("insert into activities (site_id, closer_id, type, note) values ('B1', $1, 'admin_note', 'Offer sent by text to 022 333 4444. Homeowner agreed to receive this.')", [BOB]);
    const s = (await q("select status from sites where site_id = 'B1'"))[0];
    expect(s.status).toBe("not_now");
  });
});

describe("public holidays and cooling-off", () => {
  it("the table matches the TypeScript generator, 2025-2032", async () => {
    const db = (await q("select to_char(day, 'YYYY-MM-DD') d, name from public_holidays order by day")).map((r) => `${r.d} ${r.name}`);
    const ts: string[] = [];
    for (let y = 2025; y <= 2032; y++) ts.push(...nzHolidays(y).map((x) => `${x.day} ${x.name}`));
    expect(db).toEqual(ts);
    for (const [d, n] of [["2026-12-24", 5], ["2027-01-29", 5], ["2026-07-08", 5], ["2026-04-01", 3]] as const) {
      const r = (await q("select to_char(nz_add_working_days($1::date, $2), 'YYYY-MM-DD') d", [d, n]))[0].d;
      expect(r).toBe(addWorkingDays(d, n));
    }
  });
  it("a signed deal can't move on before cooling-off ends; it can be cancelled", async () => {
    const [d] = await h.as(ADMIN, "insert into deals (site_id, closer_id, product) values ('A1', $1, '3bed') returning id, to_char(cooling_off_until, 'YYYY-MM-DD') u", [ALICE]);
    expect(d.u).toBe(addWorkingDays(nzToday(), 5));
    await expect(h.as(ADMIN, "update deals set stage = 'finance_submitted' where id = $1", [d.id])).rejects.toThrow(/Cooling-off until .*can't move to finance submitted/);
    await expect(h.as(ADMIN, "update deals set cooling_off_until = current_date where id = $1", [d.id])).rejects.toThrow(/can't be changed/);
    await expect(h.as(ADMIN, "insert into deals (site_id, product, stage) values ('A2', '2bed', 'approved')")).rejects.toThrow(/Cooling-off/);
    const [c] = await h.as(ADMIN, "update deals set stage = 'cancelled' where id = $1 returning stage", [d.id]);
    expect(c.stage).toBe("cancelled");
  });
  it("allows a site check during cooling-off but not finance from there", async () => {
    const [d] = await h.as(ADMIN, "insert into deals (site_id, product, stage) values ('A1', '3bed', 'signed') returning id");
    expect((await h.as(ADMIN, "update deals set stage = 'site_check' where id = $1 returning stage", [d.id]))[0].stage).toBe("site_check");
    await expect(h.as(ADMIN, "update deals set stage = 'finance_submitted' where id = $1", [d.id])).rejects.toThrow(/Cooling-off until/);
    expect((await h.as(ADMIN, "update deals set stage = 'cancelled' where id = $1 returning stage", [d.id]))[0].stage).toBe("cancelled");
  });
  it("after the cooling-off period the deal moves on; Settings sets the number of days", async () => {
    const [old] = await h.as(ADMIN, "insert into deals (site_id, product, signed_at) values ('A2', '2bed', now() - interval '20 days') returning id");
    const [r] = await h.as(ADMIN, "update deals set stage = 'finance_submitted' where id = $1 returning stage", [old.id]);
    expect(r.stage).toBe("finance_submitted");
    await q("update settings set cooling_off_working_days = 0 where id = 1");
    const [z] = await h.as(ADMIN, "insert into deals (site_id, product, signed_at) values ('B1', '2bed', now() - interval '1 day') returning id, cooling_off_until");
    expect((await h.as(ADMIN, "update deals set stage = 'finance_submitted' where id = $1 returning stage", [z.id]))[0].stage).toBe("finance_submitted");
    await q("update settings set cooling_off_working_days = 5 where id = 1");
  });
});
