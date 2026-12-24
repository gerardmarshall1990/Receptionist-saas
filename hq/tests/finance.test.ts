import { describe, expect, it } from "vitest";
import { allInCost, costBreakdown, paidDownAt, remainingBalance, siteNumbers, weeklyRepayment, type FinanceSettings } from "../lib/finance";

const S: FinanceSettings = {
  rate: 8, term_years: 30, crane_cost: 4000,
  price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000,
};

describe("weekly repayment", () => {
  it("matches the annuity formula worked by hand", () => {
    // r = 0.08/52 = 0.00153846..., n = 1560; ln(1+r)·n = 2.3982, (1+r)^-n = 0.09090; pmt = 376.92/0.90910 = 414.60
    const r = 0.08 / 52;
    const expected = (245000 * r) / (1 - Math.pow(1 + r, -1560));
    expect(weeklyRepayment(245000, 8, 30)).toBeCloseTo(expected, 9);
    expect(weeklyRepayment(245000, 8, 30)).toBeCloseTo(414.60, 1);
    expect(weeklyRepayment(190000, 8, 30)).toBeCloseTo(321.53, 1);
  });
  it("zero interest is a straight line", () => {
    expect(weeklyRepayment(52000, 0, 1)).toBe(1000);
  });
  it("repaying for the full term clears the loan", () => {
    expect(remainingBalance(245000, 8, 30, 30 * 52)).toBeCloseTo(0, 4);
    expect(paidDownAt(245000, 8, 30, 30)).toBeCloseTo(245000, 4);
  });
  it("paid down grows with time and is small early on a 30-year loan", () => {
    const p5 = paidDownAt(245000, 8, 30, 5), p10 = paidDownAt(245000, 8, 30, 10), p20 = paidDownAt(245000, 8, 30, 20);
    expect(p5).toBeGreaterThan(0);
    expect(p10).toBeGreaterThan(p5);
    expect(p20).toBeGreaterThan(p10);
    // balance after k payments, closed form check at 10 years
    const r = 0.08 / 52, k = 520, pmt = weeklyRepayment(245000, 8, 30);
    const bal = 245000 * Math.pow(1 + r, k) - (pmt * (Math.pow(1 + r, k) - 1)) / r;
    expect(p10).toBeCloseTo(245000 - bal, 6);
  });
});

describe("site numbers", () => {
  it("adds the crane cost only when needed", () => {
    expect(allInCost("3bed", false, S)).toBe(245000);
    expect(allInCost("3bed", true, S)).toBe(249000);
    expect(allInCost("2bed", true, S)).toBe(194000);
  });
  it("picks the option with the higher weekly surplus", () => {
    const n = siteNumbers({ fits_3bed: true, fits_2bed: true, rent_3bed_median: 865, rent_2bed_median: 681 }, S);
    expect(n["3bed"].surplus).toBeCloseTo(865 - weeklyRepayment(245000, 8, 30), 6);
    expect(n["2bed"].surplus).toBeCloseTo(681 - weeklyRepayment(190000, 8, 30), 6);
    expect(n.best).toBe("3bed"); // 450.4 vs 359.5
    const m = siteNumbers({ fits_3bed: true, fits_2bed: true, rent_3bed_median: 600, rent_2bed_median: 600 }, S);
    expect(m.best).toBe("2bed");
  });
  it("ignores options that don't fit or have no rent", () => {
    expect(siteNumbers({ fits_3bed: false, fits_2bed: true, rent_3bed_median: 2000, rent_2bed_median: 500 }, S).best).toBe("2bed");
    expect(siteNumbers({ fits_3bed: true, fits_2bed: true, rent_3bed_median: null, rent_2bed_median: 500 }, S).best).toBe("2bed");
    expect(siteNumbers({ fits_3bed: true, fits_2bed: true }, S).best).toBeNull();
  });
  it("recalculates when settings change", () => {
    const a = siteNumbers({ fits_2bed: true, rent_2bed_median: 600 }, S)["2bed"].repayment;
    const b = siteNumbers({ fits_2bed: true, rent_2bed_median: 600 }, { ...S, rate: 6 })["2bed"].repayment;
    expect(b).toBeLessThan(a);
  });
});

describe("council contributions and Watercare charge", () => {
  const C = {
    rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000,
    gfa_3bed: 65, gfa_2bed: 55, small_unit_max_m2: 65, dc_per_hue_normal: 20400, dc_per_hue_ipa: 49000,
    hue_factor_small: 0.6, hue_factor_large: 0.8, igc_small: null, igc_large: 29348,
  };
  it("65 m² counts as a small unit: DC = DC/HUE x 0.6, blank IGC not counted", () => {
    const b = costBreakdown("3bed", false, C, false);
    expect(b.small).toBe(true);
    expect(b.dc).toBe(12240);
    expect(b.igc).toBeNull();
    expect(b.total).toBe(245000 + 12240);
  });
  it("Investment Priority Areas use the higher DC per HUE", () => {
    expect(costBreakdown("3bed", false, C, true).dc).toBe(29400);
    expect(costBreakdown("2bed", true, C, true).total).toBe(190000 + 4000 + 29400);
  });
  it("adds the IGC once it is filled in, and treats '' as blank", () => {
    expect(costBreakdown("3bed", false, { ...C, igc_small: 9000 }).total).toBe(245000 + 12240 + 9000);
    expect(costBreakdown("3bed", false, { ...C, igc_small: "" }).igc).toBeNull();
  });
  it("over the small-unit size: HUE 0.8 and the larger IGC", () => {
    const b = costBreakdown("3bed", false, { ...C, gfa_3bed: 70 });
    expect(b.small).toBe(false);
    expect(b.dc).toBe(16320);
    expect(b.igc).toBe(29348);
  });
  it("repayment and surplus are on the full all-in cost", () => {
    const n = siteNumbers({ fits_3bed: true, rent_3bed_median: 800, ipa: true }, C)["3bed"];
    expect(n.allIn).toBe(274400);
    expect(n.repayment).toBeCloseTo(weeklyRepayment(274400, 8, 30), 6);
    expect(n.surplus).toBeCloseTo(800 - n.repayment, 6);
  });
});
