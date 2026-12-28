import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { offerHtml } from "../lib/templates/offer";
import { mailersHtml } from "../lib/templates/mailer";
import { DISCLAIMER, rentSourceLine, type OfferSite } from "../lib/templates/common";
import { mergePdfs } from "../lib/pdfMerge";
import { nzMidnight } from "../lib/time";
import type { Settings } from "../lib/types";

const settings = { rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000, our_fee: 15000, contact_phone: "0800 000 000", website: "example.nz", overdue_hours: 24, closer_route_size: 60,
  gfa_3bed: 65, gfa_2bed: 55, small_unit_max_m2: 65, dc_per_hue_normal: 20400, dc_per_hue_ipa: 49000, hue_factor_small: 0.6, hue_factor_large: 0.8, igc_small: 19565.64, igc_large: 29348.46, igc_single_service_share: 0.5, pim_fee: 537,
  run_rates_week: 20, run_insurance_week: 25, run_maintenance_week: 35, letting_fee_pct: 9.2, vacancy_weeks: 2, rent_factor_pct: 100 } as unknown as Settings;
const site: OfferSite = {
  site_id: "123", address: "1 Test Street Henderson Auckland 0612", suburb: "Henderson", site_m2: 820, sa2: "123400 Henderson North",
  fits_3bed: true, fits_2bed: true, crane_needed_3bed: false, crane_needed_2bed: false,
  rent_3bed_median: 700, rent_2bed_median: 590,
  rent_3bed_source: "SA2: House 3-bed, Henderson North, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)", rent_2bed_source: "SA2: House 2-bed, Henderson North, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)",
  plan: null,
};
const pages = (html: string) => html.split('<section class="page').slice(1);

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const blank = { ...settings, contact_phone: "", website: "" } as Settings;
const contactSettings = { ...settings, contact_phone: "09 555 0123", website: "https://plusonehomes.co.nz/" } as Settings;

describe("offer pack", () => {
  it("has 5 pages, each with the disclaimer", async () => {
    const p = pages(await offerHtml(site, settings));
    expect(p).toHaveLength(5);
    for (const pg of p) expect(pg).toContain(DISCLAIMER);
  });
  it("puts Best return (and the dark card) on the higher surplus only", async () => {
    // 3-bed all-in 277,343 -> 469.34/wk, surplus 230.7; 2-bed 222,343 -> 376.26/wk, surplus 223.7 -> 3-bed best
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
  it("cites the SA2 and data period in the rent source line", () => {
    const line = rentSourceLine(site, "3bed");
    expect(line).toContain("Henderson North");
    expect(line).toContain("Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)");
  });
  it("includes a QR code for the site's page", async () => {
    expect(await offerHtml(site, settings)).toContain("<svg width=");
  });
  it("addresses the homeowner only, dated this month, with live sizes and the rules from Settings", async () => {
    const html = await offerHtml(site, settings);
    const p = pages(html);
    const month = new Date().toLocaleDateString("en-NZ", { month: "long", year: "numeric", timeZone: "Pacific/Auckland" });
    expect(p[0]).toContain(`Prepared for the homeowner · ${month}`);
    expect(text(p[0])).toContain("1 Test Street, Henderson fits a 3-bedroom granny flat.");
    expect(html).not.toMatch(/The Homeowner/);
    expect(p[1]).toContain("for a 65 m² home.");
    expect(p[1]).toContain("Single storey, under 65 m²");
    expect(pages(await offerHtml(site, { ...settings, small_unit_max_m2: 60 } as Settings))[1]).toContain("Single storey, under 60 m²");
    expect(p[1]).toContain("Truck delivery");
    expect(pages(await offerHtml({ ...site, crane_needed_3bed: true, crane_needed_2bed: true }, settings))[1]).toContain("Crane lift, priced in");
    expect(pages(await offerHtml(site, { ...settings, gfa_3bed: 60 } as Settings))[1]).toContain("for a 60 m² home.");
  });
  it("never lets 3-bedroom / 2-bed break across lines", async () => {
    const html = await offerHtml(site, settings) + await mailersHtml([{ name: "R", sites: [site] }], settings, { coverSheets: false });
    const visible = html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<title>[^<]*<\/title>/, "");
    // every visible "N-bed"/"N-bedroom" sits directly inside a nowrap wrapper
    const all = visible.match(/[23]-bed(room)?/g) ?? [];
    const wrapped = visible.match(/<span class="nw">[23]-bed(room)?/g) ?? [];
    expect(all.length).toBeGreaterThan(5);
    expect(wrapped.length).toBe(all.length);
    expect(html).toContain('<span class="nw">3-bedroom</span>');
  });
  it("labels the cover surplus and shows the monthly figure", async () => {
    const p1 = pages(await offerHtml(site, settings))[0];
    expect(p1).toContain("Left after repayments, before running costs");
    expect(p1).toContain("+$231<span>/wk</span>");
    expect(p1).toContain("about $1,000 a month"); // 230.66 x 52 / 12 = 999.5 -> nearest $10
    expect(p1).not.toMatch(/a year/);
  });
  it("shows contact phone, short web address and the local contact only when set", async () => {
    const withAll = pages(await offerHtml({ ...site, assigned_closer: "u1", closer_name: "Aroha" }, contactSettings))[4];
    expect(withAll).toContain("Call <span class=\"nw\">09 555 0123</span>");
    expect(withAll).toContain("plusonehomes.co.nz<");
    expect(withAll).not.toContain("https://");
    expect(withAll).toContain("Your local contact: Aroha");
    const none = pages(await offerHtml(site, blank))[4];
    expect(none).not.toContain("Call ");
    expect(none).not.toContain("plusonehomes");
    expect(none).not.toContain("Your local contact");
  });
  it("has no adviser-payment or financial-advice wording", async () => {
    const all = (await offerHtml(site, settings) + await mailersHtml([{ name: "R", sites: [site] }], settings)).toLowerCase();
    expect(all).not.toMatch(/financial advice|how we.re paid|commission/);
  });
});

describe("offer page 3 costs", () => {
  it("itemises every cost, with no blanks or 'not yet counted'", async () => {
    const p3 = pages(await offerHtml(site, settings))[2];
    const t = text(p3);
    expect(t).toMatch(/Granny flat \$200,000 \$160,000/);
    expect(t).toMatch(/Site works \$45,000 \$30,000/);
    expect(t).toMatch(/PIM \(council project information\) \$537 \$537/);
    expect(t).toMatch(/Council contributions \$12,240 \$12,240/);
    expect(t).toMatch(/Watercare connection charge \$19,566 \$19,566/);
    expect(t).toMatch(/All-in cost, \$0 upfront \$277,343 \$222,343/);
    expect(p3.toLowerCase()).not.toContain("not yet counted");
    expect(p3).not.toContain("notyet");
  });
  it("shows repayment, rent, left after repayments, running costs and left after running costs, weekly and monthly", async () => {
    const p3 = pages(await offerHtml(site, settings))[2];
    const n = (await import("../lib/finance")).siteNumbers(site, settings)["3bed"];
    const t = text(p3);
    expect(t).toContain("Loan repayment 8% over 30 years, weekly $469/wk · $2,030/mo");
    expect(t).toContain("$700/wk · $3,030/mo");
    expect(t).toContain("Left after repayments +$231/wk · +$1,000/mo");
    expect(t).toContain(`Typical running costs rates $20, insurance $25, upkeep $35 a week, letting fee 9.2% of rent, 2 empty weeks a year $${Math.round(n.running!.total)}/wk`);
    expect(t).toContain("Left after running costs");
    expect(n.net).toBeCloseTo(230.66 - (80 + 64.4 + (700 * 2) / 52), 1);
    expect(t).toContain(`Left after running costs +$${Math.round(n.net!)}/wk`);
    expect(p3).toContain("Your lender and adviser confirm the final figures.");
    expect(p3).toContain("Henderson North, Oct 2025 to Sep 2026");
    expect(p3).not.toContain("Rent shown at");
    expect(pages(await offerHtml(site, { ...settings, rent_factor_pct: 90 } as Settings))[2]).toContain("Rent shown at 90% of the local median");
  });
  it("self-managed by default: no letting fee in running costs, and a property-manager line from Settings", async () => {
    const self = { ...settings, run_maintenance_week: 12, letting_fee_pct: 0, pm_letting_fee_pct: 9.2 } as Settings;
    const t = text(pages(await offerHtml(site, self))[2]);
    expect(t).toContain("rates $20, insurance $25, upkeep $12 a week, self-managed, 2 empty weeks a year");
    expect(t).toContain("Using a property manager? Add about $64/wk $54/wk");   // 9.2% of $700 and $590
    // with the letting fee already counted at the property-manager rate there is nothing to add
    expect(text(pages(await offerHtml(site, { ...self, letting_fee_pct: 9.2 } as Settings))[2])).not.toContain("Using a property manager");
  });
  it("halves the Watercare charge and names the service for a water-only site", async () => {
    const t = text(pages(await offerHtml({ ...site, watercare_services: "water" }, settings))[2]);
    expect(t).toMatch(/Watercare connection charge \(water only\) \$9,783 \$9,783/);
    expect(text(pages(await offerHtml({ ...site, watercare_services: "wastewater" }, settings))[2])).toContain("(wastewater only) $9,783");
  });
  it("uses the priority-area rate for IPA sites", async () => {
    expect(pages(await offerHtml({ ...site, ipa: true }, settings))[2]).toContain("$29,400");
  });
  it("shows the local rent range only when the quartiles are known", async () => {
    expect(pages(await offerHtml(site, settings))[2]).not.toContain("typical range");
    const p3 = pages(await offerHtml({ ...site, rent_3bed_lq: 640, rent_3bed_uq: 760, rent_2bed_lq: 540, rent_2bed_uq: 650 }, settings))[2];
    expect(p3).toContain("typical range below");
    expect(p3).toContain("$640–760");
  });
  it("shows one card and no badge for a 2-bed-only site", async () => {
    const p3 = pages(await offerHtml({ ...site, fits_3bed: false }, settings))[2];
    expect(p3).not.toContain("3-bedroom");
    expect(p3).toContain("2-bedroom");
    expect(p3).not.toContain("Best return");
  });
});

describe("offer page 4 value message", () => {
  it("uses the value headline and line; the only dollar figures are the loan paid down (no property value)", async () => {
    const p4 = pages(await offerHtml(site, settings))[3];
    expect(p4).toContain("Two homes + an income. Worth more than a house on its own.");
    expect(p4).toContain("A section with a second home and a rental income appeals to families wanting room for parents or adult kids, and to investors wanting income.");
    const [beforeEquity, equity] = text(p4).split("Your equity grows every week the tenant pays rent");
    expect(beforeEquity).not.toContain("$");
    expect(equity.split("By year 30")[1]).not.toContain("$");
    expect(p4.toLowerCase()).not.toMatch(/build cost|cost to build/);
    expect(p4).toContain("Not a valuation.");
  });
  it("adds back the equity chart below the comparison: loan paid down at 5, 10, 20 and 30 years from the all-in cost", async () => {
    const { siteNumbers, paidDownAt } = await import("../lib/finance");
    const n = siteNumbers(site, settings)["3bed"];
    const p4 = pages(await offerHtml(site, settings))[3];
    expect(p4.indexOf("Your section, today and with a granny flat")).toBeLessThan(p4.indexOf("Your equity grows every week the tenant pays rent"));
    const t = text(p4);
    for (const y of [5, 10, 20]) expect(t).toContain(`${y} years $${(Math.round(paidDownAt(n.allIn!, 8, 30, y) / 1000) * 1000).toLocaleString("en-NZ")}`);
    expect(t).toContain(`30 years $${Math.round(n.allIn!).toLocaleString("en-NZ")}`);
    expect(t).toContain("By year 30 the flat is fully yours, debt-free.");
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
    expect(p2).toMatch(/>\d+\.\d m from house</);
    expect(p2).toMatch(/>\d+\.\d m to boundary</);
  });
  it("draws every label once (no stroked halo copies, so PDF copy-and-paste is clean)", async () => {
    const p2 = pages(await offerHtml({ ...site, plan, footprint_3bed: "6.0x10.8" }, settings))[1];
    const back = pages(await mailersHtml([{ name: "R", sites: [{ ...site, plan }] }], settings, { coverSheets: false }))[1];
    for (const h of [p2, back]) {
      expect(h).not.toContain("paint-order");
      const labels = [...h.matchAll(/<text[^>]*>([^<]+)<\/text>/g)].map((m) => m[1]);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });
  it("falls back cleanly without a plan", async () => {
    expect(pages(await offerHtml(site, settings))[1]).toContain("Your site plan is drawn at the free site check");
  });
  it("labels the house-to-flat distance with one decimal", async () => {
    const p2 = pages(await offerHtml({ ...site, plan, footprint_3bed: "6.0x10.8" }, settings))[1];
    expect(p2).toContain(">9.2 m from house<");   // flat top edge y=-4.2 to house bottom y=5
  });
  it("on a corner section labels every street it fronts, with the address street as the main one", async () => {
    const corner = { ...plan, roads: [{ name: "Long Side Road", edges: [1], length: 40 }, { name: "Test Street", edges: [0], length: 20 }] } as OfferSite["plan"];
    const p2 = pages(await offerHtml({ ...site, plan: corner, footprint_3bed: "6.0x10.8" }, settings))[1];
    expect(p2).toMatch(/>Test Street</);
    expect(p2).toMatch(/>Long Side (Road|Rd)</);
    // the address street is the main (vertical, rotate -90) strip; the other street is drawn along its own edge
    expect(p2).toMatch(/rotate\(-90[^"]*\)"[^>]*>Test Street</);
    const back = pages(await mailersHtml([{ name: "R", sites: [{ ...site, plan: corner }] }], settings, { coverSheets: false }))[1];
    expect(back).toMatch(/>Long Side (Road|Rd)</);
  });
  it("ignores road data that doesn't match the parcel", async () => {
    const bad = { ...plan, roads: [{ name: "Nowhere Road", edges: [99], length: 5 }] } as OfferSite["plan"];
    const p2 = pages(await offerHtml({ ...site, plan: bad, footprint_3bed: "6.0x10.8" }, settings))[1];
    expect(p2).not.toContain("Nowhere");
    expect(p2).toContain("Test Street");
  });
});

describe("street abbreviations", () => {
  it("shortens only the road type at the end", async () => {
    const { abbreviateStreet } = await import("../lib/templates/sitePlan");
    expect(abbreviateStreet("Sapphire Sea Road")).toBe("Sapphire Sea Rd");
    expect(abbreviateStreet("Mount Albert Road")).toBe("Mount Albert Rd");
    expect(abbreviateStreet("The Strand")).toBe("The Strand");
  });
});

describe("mailers", () => {
  it("cover sheet + blank, then front and back per site", async () => {
    const p = pages(await mailersHtml([{ name: "R1", sites: [site, { ...site, site_id: "456" }] }], settings));
    expect(p).toHaveLength(2 + 4);
    expect(p[2]).toContain("For the homeowner at");
    expect(p[3]).toContain(DISCLAIMER);
  });
  it("front: labelled surplus with the monthly figure and the value message", async () => {
    const f = pages(await mailersHtml([{ name: "R1", sites: [site] }], settings, { coverSheets: false }))[0];
    expect(f).toContain("Left after repayments, before running costs");
    expect(f).toContain("about $1,000 a month");
    expect(f).toContain("Two homes + an income. Worth more than a house on its own.");
    expect(f).toContain("appeals to families wanting room for parents or adult kids");
    expect(f).not.toMatch(/lift your property's value/);
  });
  it("back: full costs counted, running costs, and contact lines only when set", async () => {
    const b = pages(await mailersHtml([{ name: "R1", sites: [{ ...site, assigned_closer: "u1", closer_name: "Aroha" }] }], contactSettings, { coverSheets: false }))[1];
    const t = text(b);
    expect(t).toContain("All-in $277k ( 3-bed ) or $222k ( 2-bed ) including site works and council and Watercare charges.");
    expect(t).toContain("Left after repayments +$231 +$214");
    expect(t).toContain("Typical running costs");
    expect(t).toContain("Left after running costs");
    expect(b.toLowerCase()).not.toMatch(/not included|not yet counted/);
    expect(t).toContain("Call 09 555 0123 · plusonehomes.co.nz");
    expect(t).toContain("Your local contact: Aroha");
    const none = pages(await mailersHtml([{ name: "R1", sites: [site] }], blank, { coverSheets: false }))[1];
    expect(none).not.toContain("Call ");
    expect(none).not.toContain("Your local contact");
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
