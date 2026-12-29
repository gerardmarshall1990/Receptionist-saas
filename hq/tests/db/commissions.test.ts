/**
 * Commission ledger (migration 26): rows on funding (once), bonus tiers by NZ month, cancel / re-fund, legacy deal
 * columns kept in step, RLS (closers read their own closer rows only), and admin_today() sections (admin only).
 */
import { describe, expect, it } from "vitest";
import { useTestDb, ADMIN, ALICE, BOB } from "./harness";
import { closerCommission } from "../../lib/commissions";

const h = useTestDb("commissions");

// a deal signed long ago (so cooling-off is over), funded at `funded` (timestamptz literal)
async function fundedDeal(closer: string | null, funded: string, extra: Record<string, unknown> = {}) {
  const cols = ["site_id", "closer_id", "product", "stage", "signed_at", ...Object.keys(extra)];
  const vals = ["A1", closer, "3bed", "approved", "2026-01-05T00:00:00Z", ...Object.values(extra)];
  const [d] = await h.as(ADMIN, `insert into deals (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning id`, vals);
  await h.as(ADMIN, "update deals set stage = 'funded', funded_at = $2 where id = $1", [d.id, funded]);
  return d.id as string;
}
const rows = (deal: string) => h.db.query("select kind, payee_profile, payee_name, amount::float8 as amount, basis, month::text, status from commissions where deal_id = $1 order by kind", [deal]).then((r) => r.rows);

describe("funding creates the ledger rows", () => {
  it("blank settings: rows with no amount and a basis that says what is missing", async () => {
    await h.db.query("update profiles set commission_per_sale = 0, name = 'Alice' where id = $1", [ALICE]);
    const id = await fundedDeal(ALICE, "2027-02-10T01:00:00Z", { supplier: "Acme Homes" });
    const r = await rows(id);
    expect(r.map((x) => [x.kind, x.amount, x.status])).toEqual([["closer", null, "pending"], ["lender_fee", null, "pending"], ["supplier_fee", null, "pending"]]);
    expect(r[0].basis).toMatch(/^Not set: no commission on the closer's profile and no default commission/);
    expect(r[0].payee_name).toBe("Alice");
    expect(r[2].payee_name).toBe("Acme Homes");
    expect(r[0].month).toBe("2027-02-01");
    // can't be paid until an amount is set; setting it notes who/when in the basis
    await expect(h.as(ADMIN, "update commissions set status = 'paid' where deal_id = $1 and kind = 'closer'", [id])).rejects.toThrow(/Set the amount/);
    await h.as(ADMIN, "update commissions set amount = 900 where deal_id = $1 and kind = 'closer'", [id]);
    const [c] = await rows(id);
    expect(c.basis).toMatch(/Amount set to \$900 by admin/);
    const [d] = (await h.db.query("select closer_commission::float8 c from deals where id = $1", [id])).rows;
    expect(d.c).toBe(900);
  });

  it("is created once, and an update of a funded deal changes nothing", async () => {
    await h.db.query("update settings set default_commission = 1000, supplier_fee_default = 2500, lender_fee_default = 800, commission_bonus_tiers = '[]' where id = 1");
    const id = await fundedDeal(BOB, "2027-03-03T01:00:00Z", { supplier_fee: 3000 });
    await h.as(ADMIN, "update deals set notes = 'x' where id = $1", [id]);
    await h.as(ADMIN, "update deals set stage = 'delivered' where id = $1", [id]);
    const r = await rows(id);
    expect(r).toHaveLength(3);
    expect(r.map((x) => [x.kind, x.amount])).toEqual([["closer", 1000], ["lender_fee", 800], ["supplier_fee", 3000]]);
    expect(r[0].basis).toBe("Default commission (Settings) $1,000 (no bonus tiers set)");
    expect(r[1].basis).toBe("Lender fee default (Settings) $800");
    expect(r[2].basis).toBe("Supplier fee on the deal $3,000");
  });

  it("lender referral fee from the Lenders list beats the default", async () => {
    const [l] = await h.as(ADMIN, "insert into lenders (name, referral_fee) values ('Kiwi Bank Test', 1200) returning id");
    const id = await fundedDeal(BOB, "2027-03-04T01:00:00Z", { lender_id: l.id });
    const r = await rows(id);
    expect(r[1]).toMatchObject({ kind: "lender_fee", amount: 1200, payee_name: "Kiwi Bank Test", basis: "Kiwi Bank Test referral fee (Settings → Lenders) $1,200" });
  });
});

describe("bonus tiers by NZ month", () => {
  it("counts the closer's funded deals in the NZ month, this one included; highest tier wins", async () => {
    await h.db.query("update profiles set commission_per_sale = 1500 where id = $1", [ALICE]);
    await h.db.query(`update settings set commission_bonus_tiers = '[{"min_funded_in_month": 2, "bonus_per_deal": 100}, {"min_funded_in_month": 3, "bonus_per_deal": 300}]' where id = 1`);
    // 31 Mar 2027 11:30 UTC = 1 Apr 2027 00:30 NZDT: an April deal in NZ
    const a1 = await fundedDeal(ALICE, "2027-03-31T11:30:00Z");
    const a2 = await fundedDeal(ALICE, "2027-04-02T01:00:00Z");
    const a3 = await fundedDeal(ALICE, "2027-04-20T01:00:00Z");
    const m1 = await fundedDeal(ALICE, "2027-03-30T01:00:00Z"); // March: deal 1 that month
    const [r1] = await rows(a1), [r2] = await rows(a2), [r3] = await rows(a3), [rm] = await rows(m1);
    expect([r1.month, r1.amount]).toEqual(["2027-04-01", 1500]);
    expect(r1.basis).toBe("Profile rate $1,500 (deal 1 funded in Apr 2027; no bonus tier reached)");
    expect([r2.amount, r3.amount, rm.amount, rm.month]).toEqual([1600, 1800, 1500, "2027-03-01"]);
    expect(r3.basis).toBe("Profile rate $1,500 + bonus tier 3+ funded deals in Apr 2027 (deal 3 that month): $300 = $1,800");
    // the TypeScript explainer gives the same words
    expect(closerCommission({ profileRate: 1500, defaultCommission: 1000, tiers: [{ min_funded_in_month: 2, bonus_per_deal: 100 }, { min_funded_in_month: 3, bonus_per_deal: 300 }], month: "2027-04-01", n: 3 }).basis).toBe(r3.basis);
    // another closer's deals don't count
    const b = await fundedDeal(BOB, "2027-04-21T01:00:00Z");
    expect((await rows(b))[0].amount).toBe(1000);
  });
  it("rejects malformed tiers", async () => {
    await expect(h.db.query(`update settings set commission_bonus_tiers = '[{"min_funded_in_month": 0, "bonus_per_deal": 100}]' where id = 1`)).rejects.toThrow(/check/);
    await expect(h.db.query(`update settings set commission_bonus_tiers = '{"a": 1}' where id = 1`)).rejects.toThrow(/check/);
  });
});

describe("cancel and re-fund", () => {
  it("cancelling leaves paid rows alone, cancels pending ones; funding again re-opens them", async () => {
    const id = await fundedDeal(BOB, "2027-05-05T01:00:00Z");
    await h.as(ADMIN, "update commissions set status = 'paid' where deal_id = $1 and kind = 'supplier_fee'", [id]);
    await h.as(ADMIN, "update deals set stage = 'cancelled' where id = $1", [id]);
    let r = await rows(id);
    expect(r.map((x) => [x.kind, x.status])).toEqual([["closer", "cancelled"], ["lender_fee", "cancelled"], ["supplier_fee", "paid"]]);
    expect(r[0].basis).toMatch(/Cancelled .*: deal moved to cancelled\./);
    await h.as(ADMIN, "update deals set stage = 'funded' where id = $1", [id]);
    r = await rows(id);
    expect(r.map((x) => [x.kind, x.status])).toEqual([["closer", "pending"], ["lender_fee", "pending"], ["supplier_fee", "paid"]]);
    expect(r[0].basis).not.toMatch(/Cancelled/);
  });
});

describe("legacy deal columns stay in step", () => {
  it("marking the closer row paid ticks the deal, and the deal tick marks the row", async () => {
    const id = await fundedDeal(BOB, "2027-06-05T01:00:00Z");
    await h.as(ADMIN, "update commissions set status = 'paid' where deal_id = $1 and kind = 'closer'", [id]);
    let [d] = (await h.db.query("select commission_paid, commission_paid_at is not null as at from deals where id = $1", [id])).rows;
    expect(d).toEqual({ commission_paid: true, at: true });
    const [c] = (await h.db.query("select paid_by, paid_at is not null as at from commissions where deal_id = $1 and kind = 'closer'", [id])).rows;
    expect(c).toEqual({ paid_by: ADMIN, at: true });
    await h.as(ADMIN, "update deals set commission_paid = false where id = $1", [id]);
    expect((await rows(id))[0].status).toBe("pending");
    [d] = (await h.db.query("select commission_paid from deals where id = $1", [id])).rows;
    expect(d.commission_paid).toBe(false);
  });
});

describe("RLS", () => {
  it("a closer reads only their own closer rows and can't change anything", async () => {
    const mine = await h.as(ALICE, "select kind, payee_profile from commissions");
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r: any) => r.kind === "closer" && r.payee_profile === ALICE)).toBe(true);
    expect(await h.as(ALICE, "update commissions set status = 'paid', amount = 1 returning id")).toEqual([]);
    await expect(h.as(ALICE, "insert into commissions (deal_id, kind, month) select id, 'closer', '2027-01-01' from deals limit 1")).rejects.toThrow(/row-level security|violates/);
    expect(await h.as(ALICE, "delete from commissions returning id")).toEqual([]);
    expect(await h.as(null, "select 1 from information_schema.role_table_grants where table_name = 'commissions' and grantee = 'anon'")).toEqual([]);
  });
});

describe("admin_today()", () => {
  it("is admin only", async () => {
    await expect(h.as(ALICE, "select admin_today()")).rejects.toThrow(/admin only/);
  });
  it("returns every section with today's items", async () => {
    // overdue lead, a visit today (NZ), a stuck deal, a deal whose cooling-off ends today, a red knock
    await h.db.query("insert into leads (site_id, source, name, assigned_closer, assigned_at) values ('A1', 'door', 'Old Lead', $1, now() - interval '3 days')", [ALICE]);
    const [lead] = (await h.db.query("insert into leads (site_id, source, name, assigned_closer) values ('A2', 'qr', 'Visit Today', $1) returning id", [ALICE])).rows;
    await h.db.query(`insert into visits (lead_id, closer_id, scheduled_at) values ($1, $2,
      ((now() at time zone 'Pacific/Auckland')::date + time '23:30') at time zone 'Pacific/Auckland'),
      ($1, $2, ((now() at time zone 'Pacific/Auckland')::date + 1 + time '00:30') at time zone 'Pacific/Auckland')`, [lead.id, ALICE]);
    const [st] = (await h.db.query("insert into deals (site_id, closer_id, product, stage, signed_at) values ('B1', $1, '3bed', 'signed', now() - interval '60 days') returning id", [BOB])).rows;
    await h.db.query("update deals set stage = 'site_check', site_check_at = now() - interval '9 days' where id = $1", [st.id]);
    // cooling_off_until = today: find a signing day that lands on today
    await h.db.query(`insert into deals (site_id, closer_id, product, stage, signed_at)
      select 'X1', $1, '2bed', 'signed', (d::timestamp + time '12:00') at time zone 'Pacific/Auckland'
      from generate_series((now() at time zone 'Pacific/Auckland')::date - 20, (now() at time zone 'Pacific/Auckland')::date, '1 day') d
      where nz_add_working_days(d::date, 5) = (now() at time zone 'Pacific/Auckland')::date limit 1`, [BOB]);
    await h.db.query("insert into activities (site_id, closer_id, type, lat, lng, gps_accuracy) values ('A1', $1, 'no_answer', -36.80, 174.63, 10)", [ALICE]);
    const [{ admin_today: t }] = await h.as(ADMIN, "select admin_today()");
    expect(Object.keys(t).sort()).toEqual(expect.arrayContaining(["overdue_leads", "stuck_deals", "cooling_off_today", "suspicious", "visits_today"]));
    expect(t.overdue_leads.map((l: any) => l.name)).toContain("Old Lead");
    expect(t.overdue_leads.map((l: any) => l.name)).not.toContain("Visit Today");
    expect(t.visits_today).toHaveLength(1);
    expect(t.visits_today[0]).toMatchObject({ lead_id: lead.id, name: "Visit Today", address: "2 Alice St" });
    expect(t.stuck_deals.map((d: any) => d.id)).toContain(st.id);
    expect(t.stuck_deals.find((d: any) => d.id === st.id)).toMatchObject({ stage: "site_check", days_in_stage: 9, limit_days: 5, over: 4 });
    const nWorking = (await h.db.query("select count(*)::int n from deals where cooling_off_until = (now() at time zone 'Pacific/Auckland')::date and stage = 'signed'")).rows[0].n;
    expect(t.cooling_off_today).toHaveLength(nWorking);
    expect(t.suspicious).toHaveLength(1);
    expect(t.suspicious[0]).toMatchObject({ flag: "red", site_id: "A1", closer_id: ALICE });
  });
});
