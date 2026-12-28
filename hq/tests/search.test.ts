import { describe, expect, it } from "vitest";
import { REASON_WORDS, reasonCodes, verdict } from "../lib/scanReasons";
import { addRecent, groupNet, keyAction, links, moveActive, slashOpensSearch, streetHeader, suburbHeader, type GroupSite } from "../lib/search";
import { siteNumbers, type FinanceSettings } from "../lib/finance";
import { offerHtml } from "../lib/templates/offer";
import { mailersHtml } from "../lib/templates/mailer";
import type { OfferSite } from "../lib/templates/common";
import type { Settings } from "../lib/types";

// every reason code the scanner's full outputs contain (all six areas), plus the import's NO_FIT / NOT_TIERED
const SCANNER_CODES = ["COVERAGE_OVER", "EXISTING_SECOND_DWELLING", "FITS_IF_GARAGE_REMOVED", "MULTI_ADDRESS", "NOT_TIERED", "NO_FIT",
  "NO_MAIN_OUTLINE", "OLFP_NEAR", "OVERLAY_HERITAGE", "OVERLAY_ONF", "OVERLAY_ONL", "OVERLAY_SEA", "OVERLAY_SPECIAL_CHARACTER",
  "SECOND_OUTLINE_LIKELY_ACCESSORY", "SECOND_OUTLINE_REVIEW", "TITLE_CROSS_LEASE", "TITLE_LEASEHOLD", "TITLE_OTHER", "TITLE_UNIT",
  "TITLE_UNVERIFIED", "ZONE_NOT_RESIDENTIAL", "ZONE_RURAL_REVIEW", "ZONE_UNKNOWN"];

describe("scanner reasons in plain words", () => {
  it("has words for every code in the scanned set", () => {
    for (const c of SCANNER_CODES) expect(REASON_WORDS[c], c).toBeTruthy();
  });
  it("splits | and + joined codes", () => {
    expect(reasonCodes("TITLE_CROSS_LEASE|EXISTING_SECOND_DWELLING|OVERLAY_HERITAGE+OVERLAY_SPECIAL_CHARACTER"))
      .toEqual(["TITLE_CROSS_LEASE", "EXISTING_SECOND_DWELLING", "OVERLAY_HERITAGE", "OVERLAY_SPECIAL_CHARACTER"]);
  });
  it("leads a fail with the failing rule", () => {
    const v = verdict({ status: "fail", reason_codes: "TITLE_CROSS_LEASE|EXISTING_SECOND_DWELLING" });
    expect(v.kind).toBe("fail");
    expect(v.headline).toBe("Fail: already has a second home on the section");
    expect(v.reasons[1]).toMatch(/cross-lease/);
  });
  it("reads reviews, rural zones and overlays", () => {
    expect(verdict({ status: "review", reason_codes: "SECOND_OUTLINE_REVIEW" }).headline).toBe("Review: possible second dwelling");
    expect(verdict({ status: "review", reason_codes: "ZONE_RURAL_REVIEW|OVERLAY_SEA" }).headline).toBe("Review: rural zone (rural rules to check)");
    expect(verdict({ status: "review", reason_codes: "OVERLAY_NOTABLE_TREE" }).headline).toBe("Review: planning overlay");
    expect(verdict({ status: "likely", reason_codes: "SECOND_OUTLINE_LIKELY_ACCESSORY" }).kind).toBe("review");
  });
  it("explains passes that aren't tiered", () => {
    expect(verdict({ status: "pass", lead_type: "NO_FIT", reason_codes: "NO_FIT" }).headline).toBe("Fail: neither home fits on the section");
    expect(verdict({ status: "pass", lead_type: "NO_FIT", reason_codes: "" }).headline).toBe("Fail: neither home fits on the section");
    expect(verdict({ status: "pass", lead_type: "FITS_IF_GARAGE_REMOVED", reason_codes: "FITS_IF_GARAGE_REMOVED" }).headline)
      .toBe("Review: fits only if the garage or sleepout comes down");
    expect(verdict({ status: "pass", lead_type: "FITS", reason_codes: "NOT_TIERED" }).kind).toBe("fail");
  });
  it("tiered, older-scan tiered, unknown codes and not scanned", () => {
    expect(verdict({ status: "pass", tier: "tier1", listed: true }).headline).toBe("Tier 1: on the list");
    expect(verdict({ status: "pass", tier: "tier2", listed: false }).headline).toMatch(/^Review: an earlier scan rated it Tier 2/);
    expect(verdict({ status: "fail", reason_codes: "SOMETHING_NEW", reasons: "rule: Some new rule failed" }).headline).toBe("Fail: Some new rule failed");
    expect(verdict(null).headline).toMatch(/^Not scanned: /);
  });
});

describe("search helpers", () => {
  it("group headers", () => {
    expect(streetHeader({ street: "Gardner Avenue", suburb: "New Lynn", n: 7, t1: 5, t2: 2 })).toBe("Gardner Avenue, New Lynn: 7 sites (5 Tier 1, 2 Tier 2)");
    expect(streetHeader({ street: "Hope Place", suburb: "Otara", n: 1, t1: 0, t2: 1 })).toBe("Hope Place, Otara: 1 site (0 Tier 1, 1 Tier 2)");
    expect(suburbHeader({ suburb: "Henderson", t1: 317, t2: 653 })).toBe("Henderson: 317 Tier 1, 653 Tier 2");
    expect(suburbHeader({ suburb: "North Shore", t1: 2996, t2: 11163 })).toBe("North Shore: 2,996 Tier 1, 11,163 Tier 2");
  });
  it("links follow the map / closer URL contract", () => {
    expect(links.site("admin", "123")).toBe("/map?site=123");
    expect(links.site("closer", "123")).toBe("/closer?site=123");
    expect(links.lead("closer", "abc")).toBe("/closer/leads#abc");
    expect(links.streetList("Gardner Avenue", "New Lynn")).toBe("/map?view=list&street=Gardner+Avenue&suburb=New+Lynn&sort=net%3Adesc");
    expect(links.streetMap("Gardner Avenue", "New Lynn")).toBe("/map?street=Gardner+Avenue&suburb=New+Lynn");
    expect(links.suburbList("Henderson")).toBe("/map?view=list&suburb=Henderson&sort=net%3Adesc");
    const u = new URL("http://x" + links.streetList("Gardner Avenue", "New Lynn"));
    expect(u.searchParams.get("sort")).toBe("net:desc");
  });
  it("keyboard: arrows wrap, Enter picks the highlighted (or first) option, Esc closes", () => {
    expect(moveActive(-1, 1, 5)).toBe(0);
    expect(moveActive(-1, -1, 5)).toBe(4);
    expect(moveActive(4, 1, 5)).toBe(0);
    expect(moveActive(0, -1, 5)).toBe(4);
    expect(moveActive(2, 1, 0)).toBe(-1);
    expect(keyAction("ArrowDown", 1, 3)).toEqual({ type: "move", to: 2 });
    expect(keyAction("Enter", 2, 3)).toEqual({ type: "pick", index: 2 });
    expect(keyAction("Enter", -1, 3)).toEqual({ type: "pick", index: 0 });
    expect(keyAction("Enter", -1, 0)).toEqual({ type: "pick", index: -1 });
    expect(keyAction("Escape", 1, 3)).toEqual({ type: "close" });
    expect(keyAction("a", 1, 3)).toEqual({ type: "none" });
  });
  it('"/" opens search except while typing', () => {
    expect(slashOpensSearch({ key: "/" }, { tagName: "BODY" })).toBe(true);
    expect(slashOpensSearch({ key: "/" }, { tagName: "INPUT" })).toBe(false);
    expect(slashOpensSearch({ key: "/" }, { tagName: "TEXTAREA" })).toBe(false);
    expect(slashOpensSearch({ key: "/" }, { tagName: "DIV", isContentEditable: true })).toBe(false);
    expect(slashOpensSearch({ key: "/", ctrlKey: true }, { tagName: "BODY" })).toBe(false);
    expect(slashOpensSearch({ key: "?" }, { tagName: "BODY" })).toBe(false);
  });
  it("recent searches: newest first, unique, at most 10", () => {
    let r: { q: string; label: string | null; href: string | null }[] = [];
    for (let i = 0; i < 12; i++) r = addRecent(r, { q: `q${i}`, label: null, href: null });
    expect(r).toHaveLength(10);
    expect(r[0].q).toBe("q11");
    r = addRecent(r, { q: "q5", label: "5 X St", href: "/map?site=5" });
    expect(r[0]).toEqual({ q: "q5", label: "5 X St", href: "/map?site=5" });
    expect(r.filter((x) => x.q === "q5")).toHaveLength(1);
  });
  it("group net = left after running costs of the best option from live Settings (as the map shows it)", () => {
    const s = { rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000,
      gfa_3bed: 65, gfa_2bed: 55, small_unit_max_m2: 65, dc_per_hue_normal: 20400, dc_per_hue_ipa: 49000, hue_factor_small: 0.6, hue_factor_large: 0.8,
      igc_small: 19565.64, igc_large: 29348.46, igc_single_service_share: 0.5, pim_fee: 537, run_rates_week: 20, run_insurance_week: 25,
      run_maintenance_week: 35, letting_fee_pct: 9.2, vacancy_weeks: 2, rent_factor_pct: 100 } as FinanceSettings;
    const site = { site_id: "1", address: "1 X St", suburb: "Y", tier: "tier1", status: "new", lat: 0, lon: 0, fits_3bed: true, fits_2bed: true,
      crane_needed_3bed: false, crane_needed_2bed: false, rent_3bed_median: 700, rent_2bed_median: 590, bonds_3bed: 50, bonds_2bed: 20,
      ipa: false, watercare_services: "both", site_m2: 700, score: 50, net: -999 } as GroupSite;
    const n = siteNumbers(site, s);
    expect(groupNet(site, s)).toBeCloseTo(n[n.best!].net!, 9);
    expect(groupNet(site, null)).toBe(-999);     // no settings yet: the SQL figure
    expect(groupNet({ ...site, rent_3bed_median: null, rent_2bed_median: null }, s)).toBeNull();
  });
});

describe("an overridden site (no plan, one home ticked) still renders an offer and a mailer", () => {
  const settings = { rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000, our_fee: 0,
    contact_phone: "09 555 0123", website: "example.nz", overdue_hours: 24, closer_route_size: 60, gfa_3bed: 65, gfa_2bed: 55, small_unit_max_m2: 65,
    dc_per_hue_normal: 20400, dc_per_hue_ipa: 49000, hue_factor_small: 0.6, hue_factor_large: 0.8, igc_small: 19565.64, igc_large: 29348.46,
    igc_single_service_share: 0.5, pim_fee: 537, run_rates_week: 20, run_insurance_week: 25, run_maintenance_week: 35, letting_fee_pct: 9.2,
    vacancy_weeks: 2, rent_factor_pct: 100 } as unknown as Settings;
  const site = {
    site_id: "999", address: "12 William Souter Street Forrest Hill 0620", suburb: "Forrest Hill", site_m2: 640, sa2: "130000 Forrest Hill",
    fits_3bed: false, fits_2bed: true, crane_needed_3bed: null, crane_needed_2bed: null, footprint_3bed: null, footprint_2bed: null,
    rent_3bed_median: 760, rent_2bed_median: 610, rent_3bed_source: null, rent_2bed_source: "SA2: House 2-bed, Forrest Hill, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)",
    ipa: null, watercare_services: "both", plan: null,
  } as unknown as OfferSite;
  it("offer", async () => {
    const html = await offerHtml(site, settings);
    expect(html.split('<section class="page').length - 1).toBe(5);
    expect(html).toContain("Forrest Hill");
  });
  it("mailer", async () => {
    const html = await mailersHtml([{ name: "R", sites: [site] }], settings);
    expect(html).toContain("William Souter");
  });
});
