import { describe, expect, it } from "vitest";
import { dealScore, SCORE_DEFAULTS } from "../lib/score";
import type { FinanceSettings } from "../lib/finance";

const S: FinanceSettings = {
  rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000,
  gfa_3bed: 65, gfa_2bed: 55, small_unit_max_m2: 65, dc_per_hue_normal: 20400, dc_per_hue_ipa: 49000, hue_factor_small: 0.6, hue_factor_large: 0.8,
  igc_small: 19565.64, igc_large: 29348.46, igc_single_service_share: 0.5, pim_fee: 537,
  run_rates_week: 20, run_insurance_week: 25, run_maintenance_week: 35, letting_fee_pct: 9.2, vacancy_weeks: 2, rent_factor_pct: 100,
};
const T = { ...S, ...SCORE_DEFAULTS };
const good = { fits_3bed: true, rent_3bed_median: 1100, site_m2: 1300, bonds_3bed: 150 };

describe("deal score", () => {
  it("is 100 when every part is at full marks", () => {
    const d = dealScore(good, T);
    expect(d.best).toBe("3bed");
    expect(d.parts).toEqual({ net: 1, crane: 1, ipa: 1, size: 1, rent: 1 });
    expect(d.score).toBe(100);
  });
  it("crane and priority area each cost their weight", () => {
    const crane = dealScore({ ...good, crane_needed_3bed: true }, T);
    expect(crane.parts.crane).toBe(0);
    expect(crane.score).toBe(Math.round(100 * (50 * crane.parts.net + 0 + 10 + 10 + 20) / 100));
    const ipa = dealScore({ ...good, ipa: true }, T);
    expect(ipa.parts.ipa).toBe(0);
    expect(ipa.score).toBeLessThanOrEqual(90);
  });
  it("scales net surplus, size and rent confidence linearly within the Settings ranges", () => {
    const d = dealScore({ ...good, site_m2: 825, bonds_3bed: 50 }, T);
    expect(d.parts.size).toBeCloseTo(0.5, 6);   // (825-450)/(1200-450)
    expect(d.parts.rent).toBeCloseTo(0.5, 6);   // 50/100
    expect(d.score).toBe(Math.round(100 * (50 + 10 + 10 + 5 + 10) / 100));
  });
  it("is 0 with no option that fits or no rent", () => {
    expect(dealScore({ fits_3bed: false, fits_2bed: false, rent_3bed_median: 900 }, T).score).toBe(0);
    expect(dealScore({ fits_3bed: true, rent_3bed_median: null }, T).score).toBe(0);
  });
  it("uses the weights from Settings", () => {
    const onlyNet = { ...T, score_w_crane: 0, score_w_ipa: 0, score_w_size: 0, score_w_rent: 0 };
    expect(dealScore({ ...good, crane_needed_3bed: true, ipa: true, site_m2: 100, bonds_3bed: 0 }, onlyNet).score).toBe(100);
  });
});
