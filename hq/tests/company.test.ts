import { describe, expect, it } from "vitest";
import { companyDetails, companyLine } from "../lib/templates/common";
import { agreementHtml } from "../lib/templates/agreement";
import { offerHtml } from "../lib/templates/offer";
import { mailersHtml } from "../lib/templates/mailer";
import { routeSheetHtml } from "../lib/templates/routeSheet";
import type { Settings } from "../lib/types";

const base = {
  rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000,
  gfa_3bed: 65, gfa_2bed: 55, small_unit_max_m2: 65, dc_per_hue_normal: 20400, dc_per_hue_ipa: 49000, hue_factor_small: 0.6, hue_factor_large: 0.8,
  igc_small: 19565.64, igc_large: 29348.46, igc_single_service_share: 0.5, pim_fee: 537,
  run_rates_week: 20, run_insurance_week: 25, run_maintenance_week: 12, letting_fee_pct: 0, pm_letting_fee_pct: 9.2, vacancy_weeks: 2, rent_factor_pct: 100,
  our_fee: 0, contact_phone: "", website: "", company_legal_name: "", company_number: "", nzbn: "", gst_number: "", contact_email: "", postal_address: "",
} as unknown as Settings;
const full = { ...base, company_legal_name: "Plus One Homes Limited", company_number: "8123456", nzbn: "9429051234567", gst_number: "123-456-789",
  contact_email: "hello@plusonehomes.co.nz", contact_phone: "09 555 0123", website: "https://plusonehomes.co.nz/", postal_address: "PO Box 123, Auckland 1140" } as Settings;
const site = { site_id: "S1", address: "1 Test Street", suburb: "Henderson", site_m2: 700, sa2: "Henderson North", tier: "tier1",
  fits_3bed: true, fits_2bed: true, rent_3bed_median: 700, rent_2bed_median: 590, footprint_3bed: "6.0x10.8", footprint_2bed: "5.5x10.0",
  rent_3bed_source: "SA2: House 3-bed, Henderson North, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)", rent_2bed_source: null, plan: null } as never;
const LINE = "Plus One Homes Limited · Company no. 8123456 · plusonehomes.co.nz · 09 555 0123";

describe("company details", () => {
  it("footer line: name · Company no. · short web · phone, blanks left out", () => {
    expect(companyLine(full)).toBe(LINE);
    expect(companyLine(base)).toBe("");
    expect(companyLine({ ...base, company_legal_name: "Plus One Homes Limited", contact_phone: " 09 555 0123 " })).toBe("Plus One Homes Limited · 09 555 0123");
    expect(companyLine({ ...base, company_number: "8123456" })).toBe("Company no. 8123456");
  });
  it("full details list only the filled-in ones", () => {
    expect(companyDetails(full).map(([k]) => k)).toEqual(["Company", "Company number", "NZBN", "GST number", "Postal address", "Email", "Phone", "Website"]);
    expect(companyDetails({ ...base, nzbn: "9429051234567" })).toEqual([["NZBN", "9429051234567"]]);
    expect(companyDetails(base)).toEqual([]);
  });
  it("offer, mailer and route sheet footers show the line when set and nothing when blank", async () => {
    const docs = async (s: Settings) => [await offerHtml(site, s), await mailersHtml([{ name: "R", sites: [site] }], s, { coverSheets: false }), routeSheetHtml([{ closer: "C", day: "2026-12-28", sites: [site] }], s)];
    for (const h of await docs(full)) expect(h).toContain(LINE);
    for (const h of await docs(base)) {
      expect(h).not.toContain('class="co"');
      expect(h).not.toMatch(/Company no\.|\[YOUR|undefined|null ·|· ·/);
    }
    expect((await offerHtml(site, full)).split(LINE).length - 1).toBe(5); // every offer page
  });
  it("customer agreement uses every filled-in detail and never shows a placeholder", () => {
    const h = agreementHtml(full, { propertyAddress: "1 Test Street Henderson" });
    for (const v of ["Plus One Homes Limited", "8123456", "9429051234567", "123-456-789", "PO Box 123, Auckland 1140", "hello@plusonehomes.co.nz", "plusonehomes.co.nz", "09 555 0123", "1 Test Street Henderson"]) expect(h).toContain(v);
    const blank = agreementHtml(base);
    expect(blank).not.toMatch(/\[|NZBN|GST number|Company number|Email|undefined/);
    expect(blank).toContain("Plus One Homes is paid a fee when");
    expect(blank).not.toContain("Questions");
    expect(agreementHtml({ ...base, our_fee: 5000 } as Settings)).toContain("is paid a fee of $5,000 when");
  });
});
