/**
 * Finance maths shared by the map, the offer pack, the closer app and the public page.
 *
 * Weekly repayment  = P·r / (1 − (1+r)^−n),  r = rate/100/52,  n = term_years·52,  P = all-in cost.
 * Weekly surplus    = weekly rent (SA2 bond median) − weekly repayment.
 * Loan paid down at year y = P − remaining balance after y·52 weekly repayments.
 *
 * All-in cost = supplier price + site costs (+ crane cost when the placement needs a crane)
 *             + council development contribution (DC per HUE, normal or Investment Priority Area, x HUE factor)
 *             + Watercare Infrastructure Growth Charge (when confirmed in Settings; blank = not counted yet).
 * HUE factor and IGC use the small-unit values when the product's gross floor area <= small_unit_max_m2.
 * Every figure comes from Settings. Not included: building/resource consent fees (the flat is consent-exempt)
 * and GST adjustments: see hq/README.md.
 */

export type Product = "3bed" | "2bed";
export const PRODUCTS: Product[] = ["3bed", "2bed"];
export const PRODUCT_LABEL: Record<Product, string> = { "3bed": "3-bed · 65 m²", "2bed": "2-bed · 55 m²" };
/** "3-bed · 65 m²" from the floor areas in Settings (falls back to PRODUCT_LABEL). */
export function productLabel(p: Product, s?: Partial<FinanceSettings> | null): string {
  const a = p === "3bed" ? s?.gfa_3bed : s?.gfa_2bed;
  return a == null ? PRODUCT_LABEL[p] : `${p === "3bed" ? "3" : "2"}-bed · ${Number(a)} m²`;
}

export interface FinanceSettings {
  rate: number; // % a year
  term_years: number;
  crane_cost: number;
  price_3bed: number;
  site_costs_3bed: number;
  price_2bed: number;
  site_costs_2bed: number;
  // council development contribution + Watercare charge (optional so older callers still work: missing = 0 / not counted)
  gfa_3bed?: number | null;
  gfa_2bed?: number | null;
  small_unit_max_m2?: number | null;
  dc_per_hue_normal?: number | null;
  dc_per_hue_ipa?: number | null;
  hue_factor_small?: number | null;
  hue_factor_large?: number | null;
  igc_small?: number | string | null;
  igc_large?: number | string | null;
}

export interface CostBreakdown {
  unit: number;
  site: number;
  crane: number;
  dc: number;            // council development contribution
  igc: number | null;    // Watercare Infrastructure Growth Charge; null = not confirmed, not in the total
  hueFactor: number;
  dcPerHue: number;
  small: boolean;        // product counts as a small unit (<= small_unit_max_m2)
  total: number;
}

export interface SiteFinanceInput {
  fits_3bed?: boolean | null;
  fits_2bed?: boolean | null;
  crane_needed_3bed?: boolean | null;
  crane_needed_2bed?: boolean | null;
  rent_3bed_median?: number | null;
  rent_2bed_median?: number | null;
  ipa?: boolean | null;  // Investment Priority Area (higher DC per HUE)
}

export interface ProductNumbers {
  product: Product;
  fits: boolean;
  crane: boolean;
  costs: CostBreakdown;
  allIn: number;
  rent: number | null;
  repayment: number;
  surplus: number | null;
  paidDown: Record<5 | 10 | 20 | 30, number>;
}

export interface SiteNumbers {
  "3bed": ProductNumbers;
  "2bed": ProductNumbers;
  best: Product | null;
}

export function weeklyRate(ratePct: number): number {
  return ratePct / 100 / 52;
}

export function weeklyRepayment(principal: number, ratePct: number, termYears: number): number {
  const r = weeklyRate(ratePct);
  const n = termYears * 52;
  if (n <= 0) throw new Error("term must be positive");
  if (r === 0) return principal / n;
  return (principal * r) / (1 - Math.pow(1 + r, -n));
}

/** Balance left after `weeks` weekly repayments. */
export function remainingBalance(principal: number, ratePct: number, termYears: number, weeks: number): number {
  const r = weeklyRate(ratePct);
  const n = termYears * 52;
  const k = Math.min(Math.max(weeks, 0), n);
  const pmt = weeklyRepayment(principal, ratePct, termYears);
  if (r === 0) return Math.max(principal - pmt * k, 0);
  const g = Math.pow(1 + r, k);
  return Math.max(principal * g - (pmt * (g - 1)) / r, 0);
}

export function paidDownAt(principal: number, ratePct: number, termYears: number, years: number): number {
  return principal - remainingBalance(principal, ratePct, termYears, years * 52);
}

const num = (v: unknown): number | null => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

export function costBreakdown(product: Product, crane: boolean, s: FinanceSettings, ipa = false): CostBreakdown {
  const unit = Number(product === "3bed" ? s.price_3bed : s.price_2bed);
  const site = Number(product === "3bed" ? s.site_costs_3bed : s.site_costs_2bed);
  const craneCost = crane ? Number(s.crane_cost) : 0;
  const gfa = num(product === "3bed" ? s.gfa_3bed : s.gfa_2bed);
  const max = num(s.small_unit_max_m2);
  const small = gfa != null && max != null ? gfa <= max : true;
  const hueFactor = num(small ? s.hue_factor_small : s.hue_factor_large) ?? 0;
  const dcPerHue = num(ipa ? s.dc_per_hue_ipa : s.dc_per_hue_normal) ?? 0;
  const dc = Math.round(dcPerHue * hueFactor * 100) / 100;
  const igc = num(small ? s.igc_small : s.igc_large);
  return { unit, site, crane: craneCost, dc, igc, hueFactor, dcPerHue, small, total: unit + site + craneCost + dc + (igc ?? 0) };
}

export function allInCost(product: Product, crane: boolean, s: FinanceSettings, ipa = false): number {
  return costBreakdown(product, crane, s, ipa).total;
}

export function productNumbers(site: SiteFinanceInput, product: Product, s: FinanceSettings): ProductNumbers {
  const fits = Boolean(product === "3bed" ? site.fits_3bed : site.fits_2bed);
  const crane = Boolean(product === "3bed" ? site.crane_needed_3bed : site.crane_needed_2bed);
  const rentRaw = product === "3bed" ? site.rent_3bed_median : site.rent_2bed_median;
  const rent = rentRaw == null || Number.isNaN(Number(rentRaw)) ? null : Number(rentRaw);
  const costs = costBreakdown(product, crane, s, Boolean(site.ipa));
  const allIn = costs.total;
  const rate = Number(s.rate);
  const term = Number(s.term_years);
  const repayment = weeklyRepayment(allIn, rate, term);
  const paidDown = {
    5: paidDownAt(allIn, rate, term, 5),
    10: paidDownAt(allIn, rate, term, 10),
    20: paidDownAt(allIn, rate, term, 20),
    30: paidDownAt(allIn, rate, term, 30),
  } as ProductNumbers["paidDown"];
  return { product, fits, crane, costs, allIn, rent, repayment, surplus: rent == null ? null : rent - repayment, paidDown };
}

/** Both products plus the best option: the higher weekly surplus among products that fit and have a rent. */
export function siteNumbers(site: SiteFinanceInput, s: FinanceSettings): SiteNumbers {
  const three = productNumbers(site, "3bed", s);
  const two = productNumbers(site, "2bed", s);
  const candidates = [three, two].filter((p) => p.fits && p.surplus != null);
  candidates.sort((a, b) => (b.surplus as number) - (a.surplus as number));
  return { "3bed": three, "2bed": two, best: candidates[0]?.product ?? null };
}

export const nzd = (v: number | null | undefined, dp = 0) =>
  v == null || Number.isNaN(v)
    ? "—"
    : (v < 0 ? "−$" : "$") +
      Math.abs(v).toLocaleString("en-NZ", { minimumFractionDigits: dp, maximumFractionDigits: dp });

export const signedNzd = (v: number | null | undefined) => (v == null ? "—" : (v >= 0 ? "+" : "") + nzd(v));
