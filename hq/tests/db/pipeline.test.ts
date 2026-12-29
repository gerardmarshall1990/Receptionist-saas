/**
 * Pipeline, stuck alerts and lender pack log (migration 25): stage entry time, deal log, stuck-deal alerts (idempotent,
 * one per stage entry), outbox kinds, agreement path rules, RLS, and the deal-docs storage policies (on a storage stand-in).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useTestDb, ADMIN, ALICE, BOB } from "./harness";

const h = useTestDb("pipeline");
const svc = async (sql: string, p: unknown[] = []) => {     // the server (service role, no auth.uid())
  await h.db.query("begin");
  try {
    await h.db.query("set local role service_role");
    const r = await h.db.query(sql, p);
    await h.db.query("commit");
    return r.rows;
  } catch (e) { await h.db.query("rollback"); throw e; }
};
// signed 40 days ago: cooling-off long over
const newDeal = async () =>
  (await h.as(ADMIN, "insert into deals (site_id, closer_id, product, stage, signed_at) values ('A1', $1, '3bed', 'signed', now() - interval '40 days') returning *", [ALICE]))[0];

describe("stage entry time", () => {
  it("is the stage date on first entry and 'now' when a deal comes back to a stage", async () => {
    const d = await newDeal();
    expect(Date.parse(d.stage_entered_at)).toBe(Date.parse(d.signed_at));
    // cooling-off has long passed (signed 40 days ago): site check, then finance, then back to site check
    await h.db.query("update deals set stage = 'site_check', site_check_at = now() - interval '20 days' where id = $1", [d.id]);
    await h.as(ADMIN, "update deals set stage = 'finance_submitted' where id = $1", [d.id]);
    await h.as(ADMIN, "update deals set stage = 'site_check' where id = $1", [d.id]);
    const [r] = await h.as(ADMIN, "select * from deal_stage_age() where deal_id = $1", [d.id]);
    expect([r.stage, r.days_in_stage, r.stuck]).toEqual(["site_check", 0, false]);   // not 20 days: it came back today
    const [row] = await h.as(ADMIN, "select site_check_at < now() - interval '19 days' as kept from deals where id = $1", [d.id]);
    expect(row.kept).toBe(true);                                                    // the first site check date is kept
  });
  it("a hand-corrected date for the current stage moves the entry time", async () => {
    const d = await newDeal();
    await h.db.query("update deals set stage = 'site_check' where id = $1", [d.id]);
    await h.db.query("update deals set site_check_at = now() - interval '9 days' where id = $1", [d.id]);
    const [r] = await h.as(ADMIN, "select days_in_stage, limit_days, stuck from deal_stage_age() where deal_id = $1", [d.id]);
    expect(r).toEqual({ days_in_stage: 9, limit_days: 5, stuck: true });
  });
});

describe("deal log", () => {
  it("logs every stage move and agreement upload; admins read it, closers don't, nobody writes it directly", async () => {
    const d = await newDeal();
    await h.as(ADMIN, "update deals set stage = 'site_check' where id = $1", [d.id]);
    await h.as(ADMIN, "update deals set agreement_path = $1 || '/agreement-1.pdf', agreement_name = 'signed.pdf', agreement_type = 'application/pdf' where id = $1", [d.id]);
    const log = await h.as(ADMIN, "select kind, note, from_stage, to_stage, created_by from deal_log where deal_id = $1 order by created_at, kind desc", [d.id]);
    expect(log.map((l: any) => [l.kind, l.note])).toEqual([["stage", "Signed → Site check"], ["agreement", "Signed agreement uploaded: signed.pdf"]]);
    expect(log[0].created_by).toBe(ADMIN);
    const [dd] = await h.as(ADMIN, "select agreement_uploaded_at is not null as stamped from deals where id = $1", [d.id]);
    expect(dd.stamped).toBe(true);
    expect(await h.as(ALICE, "select * from deal_log")).toEqual([]);
    await expect(h.as(ADMIN, "insert into deal_log (deal_id, kind, note) values ($1, 'stage', 'forged')", [d.id])).rejects.toThrow(/permission denied/);
  });
  it("agreement files must sit under the deal's own folder and be PDF / JPG / PNG", async () => {
    const d = await newDeal();
    await expect(h.as(ADMIN, "update deals set agreement_path = 'other/agreement.pdf', agreement_type = 'application/pdf' where id = $1", [d.id])).rejects.toThrow(/deals_agreement_path_check/);
    await expect(h.as(ADMIN, "update deals set agreement_path = $1 || '/a.exe', agreement_type = 'application/x-msdownload' where id = $1", [d.id])).rejects.toThrow(/deals_agreement_path_check/);
    await expect(h.as(ADMIN, "update deals set agreement_path = $1 || '/../x.pdf', agreement_type = 'application/pdf' where id = $1", [d.id])).rejects.toThrow(/deals_agreement_path_check/);
  });
  it("a closer can't upload an agreement or move a deal (deals are admin-written)", async () => {
    const d = await newDeal();
    const r = await h.as(ALICE, "update deals set stage = 'cancelled' returning id");
    expect(r).toEqual([]);
    const [x] = await h.as(ADMIN, "select stage from deals where id = $1", [d.id]);
    expect(x.stage).toBe("signed");
  });
});

describe("cooling-off on the board", () => {
  it("refuses finance during cooling-off with the date; site check and cancel are fine", async () => {
    const [d] = await h.as(ADMIN, "insert into deals (site_id, closer_id, product) values ('A2', $1, '2bed') returning *", [ALICE]);
    expect(d.cooling_off_until).not.toBeNull();
    await expect(h.as(ADMIN, "update deals set stage = 'finance_submitted' where id = $1", [d.id])).rejects.toThrow(/Cooling-off until/);
    await h.as(ADMIN, "update deals set stage = 'site_check' where id = $1", [d.id]);
    await expect(h.as(ADMIN, "update deals set stage = 'approved' where id = $1", [d.id])).rejects.toThrow(/Cooling-off until/);
    await h.as(ADMIN, "update deals set stage = 'cancelled' where id = $1", [d.id]);
  });
});

describe("stuck-deal alerts", () => {
  it("alert each active admin once per stage entry: notification + email + log; again only after a new entry", async () => {
    await h.db.query("update profiles set role = 'admin' where id = $1", [BOB]);           // a second admin
    await h.db.query("delete from deal_stage_alerts; delete from notifications; delete from messages");
    const d = await newDeal();
    await h.db.query("update deals set stage = 'finance_submitted', finance_submitted_at = now() - interval '8 days' where id = $1", [d.id]);
    const [{ queue_stuck_deal_alerts: n1 }] = await svc("select queue_stuck_deal_alerts()");
    expect(n1).toBeGreaterThanOrEqual(1);
    const mine = (sql: string) => h.db.query(sql, [d.id]).then((r) => r.rows);
    let msgs = await mine("select kind, channel, recipient_type, recipient_id, status, meta from messages where deal_id = $1 order by recipient_id");
    expect(msgs.map((m: any) => [m.kind, m.channel, m.recipient_type, m.recipient_id, m.status])).toEqual([
      ["deal_stuck", "email", "admin", ADMIN, "queued"], ["deal_stuck", "email", "admin", BOB, "queued"]]);
    expect(msgs[0].meta).toMatchObject({ stage: "finance_submitted", days: 8, limit_days: 7 });
    const notes = await mine("select user_id, title, body from notifications where deal_id = $1 order by user_id");
    expect(notes.map((x: any) => x.user_id)).toEqual([ADMIN, BOB]);
    expect(notes[0].body).toBe("8 days in Finance submitted (alert line 7 days). Open the deal to move it on.");
    // calling again (every minute) adds nothing
    const [{ queue_stuck_deal_alerts: n2 }] = await svc("select queue_stuck_deal_alerts()");
    expect(n2).toBe(0);
    expect(await mine("select 1 from messages where deal_id = $1")).toHaveLength(2);
    expect(await mine("select 1 from deal_log where deal_id = $1 and kind = 'stuck_alert'")).toHaveLength(1);
    // the admin sees their notification; the closer doesn't
    expect(await h.as(ADMIN, "select 1 from notifications where deal_id = $1", [d.id])).toHaveLength(1);
    expect(await h.as(ALICE, "select 1 from notifications where deal_id = $1", [d.id])).toHaveLength(0);
    // moved on and stuck in the next stage: a new alert
    await h.db.query("update deals set stage = 'approved', approved_at = now() - interval '11 days' where id = $1", [d.id]);
    await svc("select queue_stuck_deal_alerts()");
    msgs = await mine("select meta->>'stage' as stage from messages where deal_id = $1");
    expect(msgs.filter((m: any) => m.stage === "approved")).toHaveLength(2);
    // the deal's closer can't read the admin alert emails
    expect(await h.as(ALICE, "select 1 from messages where deal_id = $1", [d.id])).toEqual([]);
    await h.db.query("update profiles set role = 'closer' where id = $1", [BOB]);
  });
  it("a deal under its line, or in a stage with no line, isn't flagged", async () => {
    await h.db.query("delete from deal_stage_alerts");
    const d = await newDeal();
    await h.db.query("update deals set stage = 'site_check', site_check_at = now() - interval '4 days' where id = $1", [d.id]);
    const before = (await h.db.query("select count(*)::int n from deal_stage_alerts where deal_id = $1", [d.id])).rows[0].n;
    await svc("select queue_stuck_deal_alerts()");
    expect((await h.db.query("select count(*)::int n from deal_stage_alerts where deal_id = $1", [d.id])).rows[0].n).toBe(before);
  });
  it("is server only", async () => {
    await expect(h.as(ADMIN, "select queue_stuck_deal_alerts()")).rejects.toThrow(/permission denied/);
  });
});

describe("lender pack send log", () => {
  it("lender_pack messages are allowed, readable by admins, and linked from the deal log", async () => {
    const d = await newDeal();
    const [l] = await h.as(ADMIN, "insert into lenders (name, email) values ('Kiwi Lending', 'deals@kiwi.example') returning id");
    const [m] = await svc(`insert into messages (event_key, kind, channel, recipient_type, to_address, status, deal_id, meta)
      values ('lender_pack:t1', 'lender_pack', 'email', 'lender', 'deals@kiwi.example', 'queued', $1, '{"subject":"s","body":"b"}') returning id`, [d.id]);
    await svc("insert into deal_log (deal_id, kind, note, message_id, lender_id) values ($1, 'lender_pack_sent', 'Lender pack emailed to Kiwi Lending', $2, $3)", [d.id, m.id, l.id]);
    const log = await h.as(ADMIN, "select l.note, m.status, m.to_address from deal_log l join messages m on m.id = l.message_id where l.deal_id = $1", [d.id]);
    expect(log).toEqual([{ note: "Lender pack emailed to Kiwi Lending", status: "queued", to_address: "deals@kiwi.example" }]);
    // same send key twice = one row
    await svc(`insert into messages (event_key, kind, channel, recipient_type, status) values ('lender_pack:t1', 'lender_pack', 'email', 'lender', 'queued') on conflict (event_key) do nothing`);
    expect((await h.db.query("select count(*)::int n from messages where event_key = 'lender_pack:t1'")).rows[0].n).toBe(1);
    await expect(svc("insert into messages (event_key, kind, channel, recipient_type) values ('x', 'nonsense', 'email', 'admin')")).rejects.toThrow(/messages_kind_check/);
    expect(await h.as(ALICE, "select 1 from messages where deal_id = $1", [d.id])).toEqual([]);
  });
  it("the lender email template defaults are in Settings", async () => {
    const [s] = await h.as(ADMIN, "select tpl_lender_pack_email_subject, tpl_lender_pack_email from settings");
    expect(s.tpl_lender_pack_email_subject).toBe("Lender pack: {address} ({product})");
    expect(s.tpl_lender_pack_email).toContain("{sender}");
  });
});

describe("deal-docs storage policies", () => {
  it("only admins read or write the bucket (migration re-run on a storage stand-in)", async () => {
    await h.db.query(`create schema if not exists storage;
      create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated; grant all on storage.objects to authenticated;`);
    await h.db.query(readFileSync(join(__dirname, "../../supabase/migrations/20261229000025_pipeline.sql"), "utf8"));   // re-runnable
    const [b] = (await h.db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'deal-docs'")).rows;
    expect(b).toEqual({ public: false, file_size_limit: "10485760", allowed_mime_types: ["application/pdf", "image/jpeg", "image/png"] });
    await h.as(ADMIN, "insert into storage.objects (bucket_id, name) values ('deal-docs', 'd/agreement.pdf')");
    expect(await h.as(ADMIN, "select name from storage.objects where bucket_id = 'deal-docs'")).toHaveLength(1);
    expect(await h.as(ALICE, "select name from storage.objects where bucket_id = 'deal-docs'")).toEqual([]);
    await expect(h.as(ALICE, "insert into storage.objects (bucket_id, name) values ('deal-docs', 'd/x.pdf')")).rejects.toThrow(/row-level security/);
    expect(await h.as(ALICE, "delete from storage.objects where bucket_id = 'deal-docs' returning name")).toEqual([]);
    expect(await h.as(null, "select 1 from storage.objects").catch(() => [])).toEqual([]);
  });
});
