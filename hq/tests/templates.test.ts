import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { offerHtml } from "../lib/templates/offer";
import { mailersHtml } from "../lib/templates/mailer";
import { DISCLAIMER, rentSourceLine, type OfferSite } from "../lib/templates/common";
import { mergePdfs } from "../lib/pdfMerge";
import { nzMidnight } from "../lib/time";
import type { Settings } from "../lib/types";

const settings = { rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000, our_fee: 15000, contact_phone: "0800 000 000", website: "example.nz", overdue_hours: 24, closer_route_size: 60,
  gfa_3bed: 65, gfa_2bed: 55, small_unit_max_m2: 65, dc_per_hue_normal: 20400, dc_per_hue_ipa: 49000, hue_factor_small: 0.6, hue_factor_large: 0.8, igc_small: null, igc_large: 29348 } as unknown as Settings;
const site: OfferSite = {
  site_id: "123", address: "1 Test Street Henderson Auckland 0612", suburb: "Henderson", site_m2: 820, sa2: "123400 Henderson North",
  fits_3bed: true, fits_2bed: true, crane_needed_3bed: false, crane_needed_2bed: false,
  rent_3bed_median: 700, rent_2bed_median: 600,
  rent_3bed_source: "SA2: House 3-bed, Henderson North, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)", rent_2bed_source: "SA2: House 2-bed, Henderson North, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)",
  plan: null,
};
const pages = (html: string) => html.split('<section class="page').slice(1);

describe("offer pack", () => {
  it("has 5 pages, each with the disclaimer", async () => {
    const p = pages(await offerHtml(site, settings));
    expect(p).toHaveLength(5);
    for (const pg of p) expect(pg).toContain(DISCLAIMER);
  });
  it("puts Best return on the higher surplus only", async () => {
    // with contributions: 3-bed 257,240 -> 435.31/wk, surplus 264.7; 2-bed 202,240 -> 342.25/wk, surplus 257.8 -> 3-bed best
    const p3 = pages(await offerHtml(site, settings))[2];
    const cards = p3.split('<div class="card');
    expect(cards.find((c) => c.includes("3-bed"))).toContain("Best return");
    expect(cards.find((c) => c.includes("2-bed ·"))).not.toContain("Best return");
    const p3b = pages(await offerHtml({ ...site, rent_2bed_median: 660 }, settings))[2].split('<div class="card');
    expect(p3b.find((c) => c.includes("2-bed ·"))).toContain("Best return");
  });
  it("makes no dollar claim about property value on page 4", async () => {
    const p4 = pages(await offerHtml(site, settings))[3].toLowerCase();
    expect(p4).not.toMatch(/(property|home|house)[^.]{0,40}(value|worth)[^.]{0,40}\$\d/);
    expect(p4).not.toMatch(/adds? \$\d/);
    expect(p4).toContain("we don&#39;t put a number on what the flat adds");
  });
  it("cites the SA2 and data period in the rent source line", () => {
    const line = rentSourceLine(site, "3bed");
    expect(line).toContain("Henderson North");
    expect(line).toContain("Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)");
  });
  it("includes a QR code for the site's page", async () => {
    expect(await offerHtml(site, settings)).toContain("<svg width=");
  });
});

describe("offer page 3 costs", () => {
  it("shows council contributions and the Watercare line, and lists only what's missing", async () => {
    const p3 = pages(await offerHtml(site, settings))[2];
    expect(p3).toContain("Council contributions");
    expect(p3).toContain("$12,240");
    expect(p3).toContain("Watercare connection charge");
    expect(p3).toContain("Not yet counted");
    expect(p3).not.toMatch(/Not yet counted[\s\S]*council development contribution/i);
    const filled = pages(await offerHtml(site, { ...settings, igc_small: 9000 } as Settings))[2];
    expect(filled).not.toContain("Not yet counted");
    expect(filled).toContain("$9,000");
  });
  it("uses the priority-area rate for IPA sites", async () => {
    expect(pages(await offerHtml({ ...site, ipa: true }, settings))[2]).toContain("$29,400");
  });
});

describe("mailers", () => {
  it("cover sheet + blank, then front and back per site", async () => {
    const p = pages(await mailersHtml([{ name: "R1", sites: [site, { ...site, site_id: "456" }] }], settings));
    expect(p).toHaveLength(2 + 4);
    expect(p[2]).toContain("To The Homeowner");
    expect(p[3]).toContain(DISCLAIMER);
  });
});

describe("helpers", () => {
  it("merges PDFs in order", async () => {
    const mk = async (n: number) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i++) d.addPage(); return Buffer.from(await d.save()); };
    const out = await PDFDocument.load(await mergePdfs([await mk(2), await mk(3)]));
    expect(out.getPageCount()).toBe(5);
  });
  it("finds Auckland midnight in summer and winter", () => {
    expect(nzMidnight("2026-12-22").toISOString()).toBe("2026-12-21T11:00:00.000Z"); // NZDT +13
    expect(nzMidnight("2026-07-01").toISOString()).toBe("2026-06-30T12:00:00.000Z"); // NZST +12
  });
});
