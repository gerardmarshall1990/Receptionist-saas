import { describe, expect, it } from "vitest";
import { byMonth, cleanTiers, closerCommission, LEDGER_CSV_COLUMNS, ledgerCsv, ledgerTotals, lenderFee, money, monthLabel, supplierFee, tierFor, type LedgerRow } from "../lib/commissions";

const tiers = cleanTiers([{ min_funded_in_month: 5, bonus_per_deal: 300 }, { min_funded_in_month: 3, bonus_per_deal: 100 }, { min_funded_in_month: 0, bonus_per_deal: 50 }, { min_funded_in_month: 2.5, bonus_per_deal: 1 }, "x"]);

describe("commission amount", () => {
  it("cleans and sorts tiers", () => {
    expect(tiers).toEqual([{ min_funded_in_month: 3, bonus_per_deal: 100 }, { min_funded_in_month: 5, bonus_per_deal: 300 }]);
    expect(cleanTiers(null)).toEqual([]);
  });
  it("picks the highest tier reached", () => {
    expect(tierFor(tiers, 2)).toBeNull();
    expect(tierFor(tiers, 3)?.bonus_per_deal).toBe(100);
    expect(tierFor(tiers, 4)?.bonus_per_deal).toBe(100);
    expect(tierFor(tiers, 9)?.bonus_per_deal).toBe(300);
  });
  it("profile rate wins over the default, $0 profile means not set", () => {
    expect(closerCommission({ profileRate: 1500, defaultCommission: 1000, tiers: [], month: "2027-02-01", n: 1 }))
      .toMatchObject({ amount: 1500, basis: "Profile rate $1,500 (no bonus tiers set)" });
    expect(closerCommission({ profileRate: 0, defaultCommission: 1000, tiers, month: "2027-02-01", n: 1 }))
      .toMatchObject({ amount: 1000, basis: "Default commission (Settings) $1,000 (deal 1 funded in Feb 2027; no bonus tier reached)" });
  });
  it("adds the bonus and explains it", () => {
    const c = closerCommission({ profileRate: 1500, defaultCommission: null, tiers, month: "2027-02-01", n: 5 });
    expect(c.amount).toBe(1800);
    expect(c.basis).toBe("Profile rate $1,500 + bonus tier 5+ funded deals in Feb 2027 (deal 5 that month): $300 = $1,800");
  });
  it("blank everywhere: no amount, says what is missing and what a bonus would add", () => {
    const c = closerCommission({ profileRate: 0, defaultCommission: null, tiers, month: "2027-02-01", n: 3 });
    expect(c.amount).toBeNull();
    expect(c.basis).toBe("Not set: no commission on the closer's profile and no default commission in Settings. Bonus tier 3+ funded deals in Feb 2027 (deal 3 that month) would add $100.");
  });
  it("fees: deal, lender, default, not set", () => {
    expect(supplierFee(2000, 1000)).toMatchObject({ amount: 2000, source: "deal" });
    expect(supplierFee(null, 1000)).toMatchObject({ amount: 1000, basis: "Supplier fee default (Settings) $1,000" });
    expect(supplierFee(null, null).amount).toBeNull();
    expect(lenderFee(null, { name: "Bank", referral_fee: 750.5 }, 500)).toMatchObject({ amount: 750.5, basis: "Bank referral fee (Settings → Lenders) $750.50" });
    expect(lenderFee(null, { name: "Bank", referral_fee: null }, 500).source).toBe("default");
    expect(lenderFee(null, null, null)).toMatchObject({ amount: null, source: null });
  });
  it("money and month words", () => {
    expect([money(1234567), money(0.5), money(null)]).toEqual(["$1,234,567", "$0.50", "not set"]);
    expect(monthLabel("2027-12-01")).toBe("Dec 2027");
  });
});

const row = (p: Partial<LedgerRow>): LedgerRow => ({ id: "r", deal_id: "d1", kind: "closer", payee_profile: null, payee_name: "Alice", amount: 100, basis: "b", month: "2027-02-01", status: "pending", paid_at: null, created_at: "", ...p });
describe("totals and CSV", () => {
  it("blank amounts are counted, not added; cancelled left out", () => {
    expect(ledgerTotals([row({}), row({ status: "paid", amount: 50 }), row({ amount: null }), row({ status: "cancelled", amount: 999 })]))
      .toEqual({ pending: 100, paid: 50, notSet: 1, count: 3 });
  });
  it("groups by month, newest first", () => {
    const g = byMonth([row({ month: "2027-01-01" }), row({ month: "2027-03-01", status: "paid" }), row({ month: "2027-01-01", amount: null })]);
    expect(g.map((m) => [m.label, m.pending, m.paid, m.notSet])).toEqual([["Mar 2027", 0, 100, 0], ["Jan 2027", 100, 0, 1]]);
  });
  it("CSV has the documented columns and keeps blanks blank", () => {
    const csv = ledgerCsv([row({ address: "1 A St, Henderson", basis: 'Profile rate "x"', amount: null, kind: "lender_fee", payee_name: "Bank" })]);
    const [head, line] = csv.trim().split("\n");
    expect(head).toBe(LEDGER_CSV_COLUMNS.join(","));
    expect(head).toBe("month,kind,direction,payee,address,suburb,deal_id,funded_at,amount,status,paid_at,basis");
    expect(line).toBe('2027-02,Lender referral fee,we receive,Bank,"1 A St, Henderson",,d1,,,pending,,"Profile rate ""x"""');
  });
});
