/**
 * Finance maths shared by the map, the offer pack, the closer app and the public page.
 *
 * Weekly repayment  = P·r / (1 − (1+r)^−n),  r = rate/100/52,  n = term_years·52,  P = all-in cost.
 * Weekly surplus    = weekly rent (SA2 bond median) − weekly repayment.
 * Loan paid down at year y = P − remaining balance after y·52 weekly repayments.
 *
 * All-in cost = supplier price + site costs (+ crane cost when the placement needs a crane), all from Settings.
 * It does NOT include council development contributions, building/resource consent fees (the flat is
 * consent-exempt), connection fees beyond what "site costs" covers, or GST adjustments: see hq/README.md.
 */

export type Product = "3bed" | "2bed";
export const PRODUCTS: Product[] = ["3bed", "2bed"];
export const PRODUCT_LABEL: Record<Product, string> = { "3bed": "3-bed · 70 m²", "2bed": "2-bed · 55 m²" };

export interface FinanceSettings {
  rate: number; // % a year
  term_years: number;
  crane_cost: number;
  price_3bed: number;
  site_costs_3bed: number;
  price_2bed: number;
  site_costs_2bed: number;
}

export interface SiteFinanceInput {
  fits_3bed?: boolean | null;
  fits_2bed?: boolean | null;
  crane_needed_3bed?: boolean | null;
  crane_needed_2bed?: boolean | null;
  rent_3bed_median?: number | null;
  rent_2bed_median?: number | null;
}

export interface ProductNumbers {
  product: Product;
  fits: boolean;
  crane: boolean;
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

export function allInCost(product: Product, crane: boolean, s: FinanceSettings): number {
  const base = product === "3bed" ? s.price_3bed + s.site_costs_3bed : s.price_2bed + s.site_costs_2bed;
  return Number(base) + (crane ? Number(s.crane_cost) : 0);
}

export function productNumbers(site: SiteFinanceInput, product: Product, s: FinanceSettings): ProductNumbers {
  const fits = Boolean(product === "3bed" ? site.fits_3bed : site.fits_2bed);
  const crane = Boolean(product === "3bed" ? site.crane_needed_3bed : site.crane_needed_2bed);
  const rentRaw = product === "3bed" ? site.rent_3bed_median : site.rent_2bed_median;
  const rent = rentRaw == null || Number.isNaN(Number(rentRaw)) ? null : Number(rentRaw);
  const allIn = allInCost(product, crane, s);
  const rate = Number(s.rate);
  const term = Number(s.term_years);
  const repayment = weeklyRepayment(allIn, rate, term);
  const paidDown = {
    5: paidDownAt(allIn, rate, term, 5),
    10: paidDownAt(allIn, rate, term, 10),
    20: paidDownAt(allIn, rate, term, 20),
    30: paidDownAt(allIn, rate, term, 30),
  } as ProductNumbers["paidDown"];
  return { product, fits, crane, allIn, rent, repayment, surplus: rent == null ? null : rent - repayment, paidDown };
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
