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
  it("puts Best return (and the dark card) on the higher surplus only", async () => {
    // with contributions: 3-bed 257,240 -> 435.31/wk, surplus 264.7; 2-bed 202,240 -> 342.25/wk, surplus 257.8 -> 3-bed best
    const p3 = pages(await offerHtml(site, settings))[2];
    const cards = p3.split('<div class="pc');
    const three = cards.find((c) => c.includes("3-bedroom"))!, two = cards.find((c) => c.includes("2-bedroom"))!;
    expect(three).toContain("Best return");
    expect(three.startsWith(" dark")).toBe(true);
    expect(two).not.toContain("Best return");
    const p3b = pages(await offerHtml({ ...site, rent_2bed_median: 660 }, settings))[2].split('<div class="pc');
    expect(p3b.find((c) => c.includes("2-bedroom"))).toContain("Best return");
    expect(p3b.find((c) => c.includes("3-bedroom"))).not.toContain("Best return");
  });
  it("makes no dollar claim about property value on page 4", async () => {
    const p4 = pages(await offerHtml(site, settings))[3].toLowerCase();
    expect(p4).not.toMatch(/(property|home|house)[^.]{0,40}(value|worth)[^.]{0,40}\$\d/);
    expect(p4).not.toMatch(/adds? \$\d/);
    expect(p4).toContain("a registered valuer can give you your figure");
    expect(p4).toContain("not a valuation.");
  });
  it("computes the equity bars from the loan, ending at the full loan", async () => {
    const p4 = pages(await offerHtml(site, settings))[3];
    // 257,240 at 8% over 30 years, weekly: principal repaid after 5/10/20 years, rounded to $1,000
    const n = (await import("../lib/finance")).siteNumbers(site, settings)["3bed"];
    for (const y of [5, 10, 20] as const) expect(p4).toContain(`$${(Math.round(n.paidDown[y] / 1000) * 1000).toLocaleString("en-NZ")}`);
    expect(p4).toContain("$257,240");
    expect(p4).toContain("8% over 30 years");
  });
  it("cites the SA2 and data period in the rent source line", () => {
    const line = rentSourceLine(site, "3bed");
    expect(line).toContain("Henderson North");
    expect(line).toContain("Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)");
  });
  it("includes a QR code for the site's page", async () => {
    expect(await offerHtml(site, settings)).toContain("<svg width=");
  });
  it("addresses the homeowner only, with live sizes and the phone from Settings", async () => {
    const html = await offerHtml(site, settings);
    const p = pages(html);
    expect(p[0]).toContain("Prepared for the homeowner · ");
    expect(p[0]).toContain("1 Test Street, Henderson fits a 3-bedroom granny flat.");
    expect(html).not.toMatch(/The Homeowner/);
    expect(p[1]).toContain("for a 65 m² home.");
    expect(p[1]).toContain("Single storey, 70 m² or less");
    expect(p[1]).toContain("Truck delivery");
    expect(pages(await offerHtml({ ...site, crane_needed_3bed: true }, settings))[1]).toContain("Crane lift, priced in");
    expect(pages(await offerHtml(site, { ...settings, gfa_3bed: 60 } as Settings))[1]).toContain("for a 60 m² home.");
    expect(p[4]).toContain("Or call 0800 000 000.");
    expect(pages(await offerHtml(site, { ...settings, contact_phone: "" } as Settings))[4]).not.toContain("Or call");
  });
});

describe("offer page 3 costs", () => {
  const notYet = (p3: string) => p3.split('class="notyet')[1].split("</div>")[0];
  it("itemises council contributions and the Watercare line, and lists only what's missing", async () => {
    const p3 = pages(await offerHtml(site, settings))[2];
    expect(p3).toContain("Council contributions");
    expect(p3).toContain("$12,240");
    expect(p3).toContain("Watercare connection charge");
    expect(p3).toContain("not yet counted");
    expect(p3).toContain("$257,240");
    expect(notYet(p3)).toContain("Not yet counted");
    expect(notYet(p3)).toContain("the Watercare connection charge");
    expect(notYet(p3)).not.toMatch(/council development contribution/i);
    expect(notYet(p3)).toContain("Henderson North, Oct 2025 to Sep 2026");
    const filled = pages(await offerHtml(site, { ...settings, igc_small: 9000 } as Settings))[2];
    expect(filled).not.toContain("not yet counted");
    expect(notYet(filled)).not.toContain("Watercare");
    expect(filled).toContain("$9,000");
    const noDc = pages(await offerHtml(site, { ...settings, dc_per_hue_normal: null } as unknown as Settings))[2];
    expect(notYet(noDc)).toMatch(/council development contribution \(rate not set\)/);
  });
  it("uses the priority-area rate for IPA sites", async () => {
    expect(pages(await offerHtml({ ...site, ipa: true }, settings))[2]).toContain("$29,400");
  });
  it("shows the local rent range only when the quartiles are known", async () => {
    expect(pages(await offerHtml(site, settings))[2]).not.toContain("typical range");
    const p3 = pages(await offerHtml({ ...site, rent_3bed_lq: 640, rent_3bed_uq: 760, rent_2bed_lq: 540, rent_2bed_uq: 650 }, settings))[2];
    expect(p3).toContain("Local rent, typical range");
    expect(p3).toContain("$640–760");
  });
  it("shows one card and no badge for a 2-bed-only site", async () => {
    const p3 = pages(await offerHtml({ ...site, fits_3bed: false }, settings))[2];
    expect(p3).not.toContain("3-bedroom");
    expect(p3).toContain("2-bedroom");
    expect(p3).not.toContain("Best return");
  });
});

describe("site diagram", () => {
  const plan = {
    parcel: [[-10, -20], [10, -20], [10, 20], [-10, 20], [-10, -20]],
    setback: [[[-8, -18], [8, -18], [8, 18], [-8, 18], [-8, -18]]],
    buildings: [{ cls: "main_house", ring: [[-6, 5], [6, 5], [6, 15], [-6, 15], [-6, 5]] }],
    fp3: [[-3, -15], [3, -15], [3, -4.2], [-3, -4.2], [-3, -15]], fp3_eaves: null,
    fp2: null, fp2_eaves: null,
  } as OfferSite["plan"];
  it("draws the real plan with labels, setback, north arrow and scale bar", async () => {
    const p2 = pages(await offerHtml({ ...site, plan, footprint_3bed: "6.0x10.8" }, settings))[1];
    expect(p2).toContain("Main house");
    expect(p2).toContain("New 3-bed");
    expect(p2).toContain("6.0 × 10.8 m");
    expect(p2).toContain("Test Street"); // street label from the address
    expect(p2).toContain(">N<");
    expect(p2).toContain("2 m setback line");
    expect(p2).toMatch(/>\d+ m from the house</);
  });
  it("falls back cleanly without a plan", async () => {
    expect(pages(await offerHtml(site, settings))[1]).toContain("Your site plan is drawn at the free site check");
  });
});

describe("mailers", () => {
  it("cover sheet + blank, then front and back per site", async () => {
    const p = pages(await mailersHtml([{ name: "R1", sites: [site, { ...site, site_id: "456" }] }], settings));
    expect(p).toHaveLength(2 + 4);
    expect(p[2]).toContain("For the homeowner at");
    expect(p[2]).toContain("A 3-bedroom home behind yours");
    expect(p[3]).toContain(DISCLAIMER);
  });
  it("prints live numbers and says what is not included", async () => {
    const p = pages(await mailersHtml([{ name: "R1", sites: [site] }], settings, { coverSheets: false }));
    expect(p[1]).toContain("All-in $257k (3-bed) or $202k (2-bed), $0 upfront, 8% over 30 years.");
    expect(p[1]).toContain("Rates, insurance, upkeep and the Watercare connection charge not included.");
    expect(p[1]).not.toMatch(/council contributions not included/i);
    const filled = pages(await mailersHtml([{ name: "R1", sites: [site] }], { ...settings, igc_small: 9000 } as Settings, { coverSheets: false }));
    expect(filled[1]).toContain("Rates, insurance and upkeep not included.");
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
