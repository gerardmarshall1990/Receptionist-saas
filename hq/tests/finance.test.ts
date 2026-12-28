import { describe, expect, it } from "vitest";
import { allInCost, costBreakdown, flatRent, monthly, pmExtra, paidDownAt, remainingBalance, runningCosts, siteNumbers, weeklyRepayment, type FinanceSettings } from "../lib/finance";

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

describe("council contributions, PIM and Watercare charge", () => {
  const C = {
    rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000,
    gfa_3bed: 65, gfa_2bed: 55, small_unit_max_m2: 65, dc_per_hue_normal: 20400, dc_per_hue_ipa: 49000,
    hue_factor_small: 0.6, hue_factor_large: 0.8, igc_small: 19565.64, igc_large: 29348.46, igc_single_service_share: 0.5, pim_fee: 537,
  };
  it("65 m² is a small unit: DC x 0.6, small IGC, PIM, all in the total", () => {
    const b = costBreakdown("3bed", false, C, false);
    expect(b.small).toBe(true);
    expect(b.dc).toBe(12240);
    expect(b.igc).toBe(19565.64);
    expect(b.pim).toBe(537);
    expect(b.total).toBeCloseTo(200000 + 45000 + 537 + 12240 + 19565.64, 2); // 277,342.64, same as the SQL cost_breakdown
  });
  it("small IGC is two-thirds of the larger one", () => {
    expect(C.igc_small).toBeCloseTo((C.igc_large * 2) / 3, 2);
  });
  it("water-only or wastewater-only sites pay the single-service share", () => {
    for (const sv of ["water", "wastewater"]) {
      const b = costBreakdown("3bed", false, C, false, sv);
      expect(b.singleService).toBe(true);
      expect(b.igc).toBe(9782.82);
    }
    expect(costBreakdown("3bed", false, C, false, "both").igc).toBe(19565.64);
  });
  it("Investment Priority Areas use the higher DC per HUE", () => {
    expect(costBreakdown("3bed", false, C, true).dc).toBe(29400);
    expect(costBreakdown("2bed", true, C, true).total).toBeCloseTo(190000 + 4000 + 537 + 29400 + 19565.64, 2);
  });
  it("over the small-unit size: HUE 0.8 and the larger IGC", () => {
    const b = costBreakdown("3bed", false, { ...C, gfa_3bed: 70 });
    expect(b.small).toBe(false);
    expect(b.dc).toBe(16320);
    expect(b.igc).toBe(29348.46);
  });
  it("repayment and surplus are on the full all-in cost", () => {
    const n = siteNumbers({ fits_3bed: true, rent_3bed_median: 800, ipa: true }, C)["3bed"];
    expect(n.allIn).toBeCloseTo(245000 + 537 + 29400 + 19565.64, 2);
    expect(n.repayment).toBeCloseTo(weeklyRepayment(n.allIn, 8, 30), 6);
    expect(n.surplus).toBeCloseTo(800 - n.repayment, 6);
  });
});

describe("rent factor, running costs and monthly figures", () => {
  const R = { ...S, run_rates_week: 20, run_insurance_week: 25, run_maintenance_week: 35, letting_fee_pct: 9.2, vacancy_weeks: 2, rent_factor_pct: 100 };
  it("running costs: fixed weekly amounts + letting fee % of rent + vacancy weeks of rent", () => {
    const r = runningCosts(650, R);
    expect(r.letting).toBeCloseTo(59.8, 6);       // 9.2% of 650
    expect(r.vacancy).toBeCloseTo(25, 6);         // 650 x 2 / 52
    expect(r.total).toBeCloseTo(20 + 25 + 35 + 59.8 + 25, 6);
  });
  it("left after running costs = left after repayments - running costs", () => {
    const n = siteNumbers({ fits_3bed: true, rent_3bed_median: 650 }, R)["3bed"];
    expect(n.running!.total).toBeCloseTo(164.8, 6);
    expect(n.net).toBeCloseTo(n.surplus! - 164.8, 6);
  });
  it("the rent factor scales the rent before everything else", () => {
    const n = siteNumbers({ fits_3bed: true, rent_3bed_median: 700 }, { ...R, rent_factor_pct: 90 })["3bed"];
    expect(n.rent).toBeCloseTo(630, 6);
    expect(n.running!.letting).toBeCloseTo(630 * 0.092, 6);
    expect(flatRent(700, { rent_factor_pct: 90 })).toBeCloseTo(630, 6);
    expect(flatRent(null, R)).toBeNull();
  });
  it("property-manager extra = rent x (PM fee % - letting fee % already counted), never negative", () => {
    expect(pmExtra(671, { letting_fee_pct: 0, pm_letting_fee_pct: 9.2 })).toBeCloseTo(61.732, 6);
    expect(pmExtra(671, { letting_fee_pct: 9.2, pm_letting_fee_pct: 9.2 })).toBe(0);
    expect(pmExtra(671, { letting_fee_pct: 12, pm_letting_fee_pct: 9.2 })).toBe(0);
    expect(pmExtra(null, { pm_letting_fee_pct: 9.2 })).toBeNull();
  });
  it("monthly = weekly x 52 / 12, to the nearest $10", () => {
    expect(monthly(232)).toBe(1010);   // 1005.33
    expect(monthly(100)).toBe(430);    // 433.33
    expect(monthly(-50)).toBe(-220);   // -216.67
  });
});
