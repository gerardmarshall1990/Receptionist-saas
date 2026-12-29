import { describe, expect, it } from "vitest";
import { buildForecast, daysAhead, forecastLine, type ForecastDeal, type ForecastSettings } from "../lib/forecast";

const S: ForecastSettings = { deal_alert_site_check_days: 5, deal_alert_finance_days: 7, deal_alert_approved_days: 10,
  stage_prob_signed: 20, stage_prob_site_check: 40, stage_prob_finance_submitted: 60, stage_prob_approved: 90, stage_prob_funded: 100,
  supplier_fee_default: 2000, lender_fee_default: null };
const NOW = "2027-02-10T00:00:00Z";
const deal = (p: Partial<ForecastDeal>): ForecastDeal => ({ id: "d", stage: "signed", our_fee: 5000, fee_paid: false, supplier_fee: null, lender_fee: null, lender_id: null,
  signed_at: null, site_check_at: null, finance_submitted_at: null, approved_at: null, funded_at: null, delivered_at: null, ...p });

describe("forecast", () => {
  it("days ahead by stage", () => {
    expect(daysAhead("signed", S).days).toBe(22);
    expect(daysAhead("finance_submitted", S).days).toBe(17);
    expect(daysAhead("approved", S).days).toBe(10);
    expect(daysAhead("funded", S).days).toBe(0);
  });
  it("sums the parts that are set, lists the ones that aren't, weights by stage", () => {
    const l = forecastLine(deal({ stage: "approved", approved_at: "2027-02-05T00:00:00Z" }), S, new Map(), [], NOW)!;
    expect(l.parts.map((p) => [p.part, p.amount])).toEqual([["our_fee", 5000], ["supplier_fee", 2000], ["lender_fee", null]]);
    expect(l.total).toBe(7000);
    expect(l.notSet).toEqual(["Lender fee"]);
    expect(l.weighted).toBe(6300);
    expect(l.expectedDay).toBe("2027-02-15");
    expect(l.month).toBe("2027-02-01");
    expect(l.monthHow).toBe("entered approved 5 Feb 2027 + approved-to-funded 10 days = 15 Feb 2027");
  });
  it("assigns NZ months: funded 28 Feb 12:00 UTC is 1 Mar in NZ; finance 20 Feb + 17 days = 9 Mar", () => {
    expect(forecastLine(deal({ stage: "funded", funded_at: "2027-02-28T12:00:00Z" }), S, new Map(), [], NOW)!.month).toBe("2027-03-01");
    expect(forecastLine(deal({ stage: "finance_submitted", finance_submitted_at: "2027-02-20T00:00:00Z" }), S, new Map(), [], NOW)!.expectedDay).toBe("2027-03-09");
  });
  it("a date already past lands in this month", () => {
    const l = forecastLine(deal({ stage: "approved", approved_at: "2026-12-01T00:00:00Z" }), S, new Map(), [], NOW)!;
    expect([l.late, l.month]).toEqual([true, "2027-02-01"]);
  });
  it("received parts drop out; funded deals use the ledger; lender fee from the lender", () => {
    const lenders = new Map([["L", { id: "L", name: "Bank", referral_fee: 900 }]]);
    expect(forecastLine(deal({ stage: "signed", signed_at: NOW, lender_id: "L" }), S, lenders, [], NOW)!.parts[2]).toMatchObject({ amount: 900, how: "lender's referral fee" });
    const l = forecastLine(deal({ id: "F", stage: "funded", funded_at: NOW, fee_paid: true }), S, new Map(),
      [{ deal_id: "F", kind: "supplier_fee", amount: 2500, status: "paid", paid_at: NOW, month: "2027-02-01" }, { deal_id: "F", kind: "lender_fee", amount: 400, status: "pending", paid_at: null, month: "2027-02-01" }], NOW)!;
    expect(l.parts.map((p) => [p.part, p.amount])).toEqual([["lender_fee", 400]]);
    expect(forecastLine(deal({ id: "F", stage: "funded", funded_at: NOW, fee_paid: true }), S, new Map(),
      [{ deal_id: "F", kind: "supplier_fee", amount: 1, status: "paid", paid_at: NOW, month: "" }, { deal_id: "F", kind: "lender_fee", amount: 1, status: "paid", paid_at: NOW, month: "" }], NOW)).toBeNull();
    expect(forecastLine(deal({ stage: "cancelled" }), S, new Map(), [], NOW)).toBeNull();
  });
  it("blank probabilities: unweighted only, and the stages missing are named", () => {
    const f = buildForecast([deal({ id: "a", signed_at: NOW }), deal({ id: "b", stage: "approved", approved_at: NOW })],
      { ...S, stage_prob_signed: null }, [], [], NOW);
    expect(f.missingProbStages).toEqual(["signed"]);
    expect(f.noProbDeals).toBe(1);
    expect(f.unweighted).toBe(14000);
    expect(f.weighted).toBe(6300);
    expect(f.months.map((m) => [m.month, m.deals, m.unweighted, m.weighted, m.unweightedDeals])).toEqual([["2027-02-01", 1, 7000, 6300, 0], ["2027-03-01", 1, 7000, 0, 1]]);
  });
  it("received to date: our fees marked received + paid supplier / lender rows, by NZ month", () => {
    const f = buildForecast([deal({ id: "x", stage: "cancelled", fee_paid: true, fee_paid_at: "2027-01-31T12:00:00Z", our_fee: 1000 })], S, [],
      [{ deal_id: "y", kind: "supplier_fee", amount: 300, status: "paid", paid_at: "2027-02-02T00:00:00Z", month: "2027-02-01" },
       { deal_id: "y", kind: "closer", amount: 999, status: "paid", paid_at: "2027-02-02T00:00:00Z", month: "2027-02-01" }], NOW);
    expect(f.received).toMatchObject({ total: 1300, ourFees: 1000, supplier: 300, lender: 0 });
    expect(f.received.byMonth).toEqual([{ month: "2027-02-01", amount: 1300 }]);
  });
});

describe("stage entered date", () => {
  it("uses the pipeline board's stage_entered_at when there is one", () => {
    const l = forecastLine(deal({ stage: "approved", approved_at: "2027-01-01T00:00:00Z", stage_entered_at: "2027-02-08T00:00:00Z" }), S, new Map(), [], NOW)!;
    expect(l.expectedDay).toBe("2027-02-18");
  });
});
