/**
 * Deal flow groundwork (migration 24): stage age + alert lines, lenders admin-only.
 */
import { describe, expect, it } from "vitest";
import { useTestDb, ADMIN, ALICE } from "./harness";

const h = useTestDb("deal_flow_base");

describe("deal stage age", () => {
  it("flags a deal past its stage's line and not before", async () => {
    const [d] = await h.as(ADMIN, "insert into deals (site_id, closer_id, product, stage, signed_at) values ('A1', $1, '3bed', 'signed', now() - interval '30 days') returning id", [ALICE]);
    await h.db.query("update deals set stage = 'site_check', site_check_at = now() - interval '6 days' where id = $1", [d.id]);
    let [r] = await h.as(ADMIN, "select * from deal_stage_age() where deal_id = $1", [d.id]);
    expect([r.stage, r.days_in_stage, r.limit_days, r.stuck]).toEqual(["site_check", 6, 5, true]);
    await h.db.query("update settings set deal_alert_site_check_days = 7 where id = 1");
    [r] = await h.as(ADMIN, "select * from deal_stage_age() where deal_id = $1", [d.id]);
    expect(r.stuck).toBe(false);
    await h.db.query("update settings set deal_alert_site_check_days = 5 where id = 1");
    // the closer sees their own deal, another closer none
    expect(await h.as(ALICE, "select deal_id from deal_stage_age()")).toHaveLength(1);
  });
  it("signed and funded deals are never stuck", async () => {
    const rows = await h.as(ADMIN, "select stage, stuck from deal_stage_age() where stage in ('signed', 'funded')");
    expect(rows.every((r: any) => r.stuck === false)).toBe(true);
  });
});

describe("lenders", () => {
  it("are admin only", async () => {
    await h.as(ADMIN, "insert into lenders (name, email) values ('Test Bank', 'deals@test.example')");
    expect(await h.as(ALICE, "select * from lenders")).toEqual([]);
    await expect(h.as(ALICE, "insert into lenders (name) values ('X')")).rejects.toThrow(/row-level security/);
  });
  it("blank money settings stay blank", async () => {
    const [s] = await h.as(ADMIN, "select stage_prob_signed, default_commission, supplier_fee_default, lender_fee_default, deal_alert_finance_days from settings");
    expect(s).toEqual({ stage_prob_signed: null, default_commission: null, supplier_fee_default: null, lender_fee_default: null, deal_alert_finance_days: 7 });
  });
});
