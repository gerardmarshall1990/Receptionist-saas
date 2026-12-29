import { describe, expect, it } from "vitest";
import {
  activeFilterCount, applyFilters, computeMetrics, FILTER_KEYS, filtersToParams, parseAddresses, parseExtras, parseFilters, parsePoints,
  type FilterContext, type MapFilters,
} from "../lib/points";
import { toCsv } from "../lib/csv";
import { SCORE_DEFAULTS } from "../lib/score";
import type { FinanceSettings } from "../lib/finance";

export const S: FinanceSettings = {
  rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000,
  gfa_3bed: 65, gfa_2bed: 55, small_unit_max_m2: 65, dc_per_hue_normal: 20400, dc_per_hue_ipa: 49000, hue_factor_small: 0.6, hue_factor_large: 0.8,
  igc_small: 19565.64, igc_large: 29348.46, igc_single_service_share: 0.5, pim_fee: 537,
  run_rates_week: 20, run_insurance_week: 25, run_maintenance_week: 35, letting_fee_pct: 9.2, vacancy_weeks: 2, rent_factor_pct: 100,
};
const T = { ...S, ...SCORE_DEFAULTS };

// 0 id, lat, lng, tier, status, territory, closer, area, suburb, fits3, crane3, crane2, hasLead, dnk, last, m2, rent3, rent2, fits2, ipa, services, bonds3, bonds2, tags
const raw = [
  ["1", -36.8, 174.6, 1, "new", "T1", "C1", "Henderson", "Henderson", true, false, false, false, false, null, 700, 1100, 600, true, false, "both", 120, 40, ["dog"]],
  ["2", -36.8, 174.6, 2, "lead", null, null, "Central", "Grey Lynn", false, true, false, true, false, 1766361600, 500, null, 650, true, true, "water", null, 80, []],
  ["3", -36.8, 174.6, 1, "knocked", "T2", null, "Henderson", "Glendene", true, true, true, false, true, 1766448000, 900, 800, 700, false, false, "both", 10, 10, ["Elderly owner", "dog"]],
  ["4", -36.8, 174.6, 2, "new", null, null, "Henderson", "Henderson", false, false, false, false, false, null, 400, null, null, false, false, "both", null, null, []],
];
const pts = parsePoints(raw);
const metrics = computeMetrics(pts, T);
const ctx: FilterContext = {
  metrics,
  extras: parseExtras([["1", ["qr"], 1, 1, false, false], ["3", ["door", "referral"], 2, 0, true, true]]),
  addresses: parseAddresses([["1", "30 Gardner Avenue New Lynn"], ["2", "2/14 Gardner Ave, Grey Lynn"], ["3", "5 Main Road Glendene"], ["4", "7 Gardner Avenue Henderson"]]),
  territoryCloser: new Map([["T1", "C9"], ["T2", "C2"]]),
};
const ids = (f: MapFilters, c: FilterContext = ctx) => applyFilters(pts, f, c).map((p) => p.id);

describe("map points", () => {
  it("parses the compact payload", () => {
    expect(pts[1]).toMatchObject({ id: "2", tier: 2, crane3: true, hasLead: true, rent3: null, rent2: 650, ipa: true, services: "water", bonds2: 80 });
    expect(pts[2].tags).toEqual(["Elderly owner", "dog"]);
  });
  it("computes the best option's numbers and deal score once per site", () => {
    const m1 = metrics.get("1")!;
    expect(m1.best).toBe("3bed");
    expect(m1.net).toBeCloseTo(m1.surplus! - (20 + 25 + 35 + 1100 * 0.092 + 1100 * 2 / 52), 6);
    expect(m1.monthly).toBe(Math.round((m1.net! * 52) / 12 / 10) * 10);
    expect(m1.rent).toBe(1100);
    expect(m1.score).toBeGreaterThan(0);
    const m4 = metrics.get("4")!;
    expect(m4).toMatchObject({ best: null, net: null, monthly: null, rent: null, cost: null, score: 0 });
    expect(metrics.get("2")!.best).toBe("2bed");
    expect(metrics.get("2")!.crane).toBe(false); // the 2-bed needs no crane even though the 3-bed would
  });
});

describe("filters", () => {
  it("tier (new 1|2 and old tier1 values), area, suburb (multi, any case)", () => {
    expect(ids({ tier: "1" })).toEqual(["1", "3"]);
    expect(ids(parseFilters({ tier: "tier2" }))).toEqual(["2", "4"]);
    expect(ids({ area: "Central" })).toEqual(["2"]);
    expect(ids({ suburb: "grey lynn" })).toEqual(["2"]);
    expect(ids({ suburb: "Glendene,Grey Lynn" })).toEqual(["2", "3"]);
  });
  it("street matches the street part of the address, any case; nothing until addresses load", () => {
    expect(ids({ street: "gardner avenue" })).toEqual(["1", "2", "4"]);
    expect(ids({ street: "Gardner Avenue", suburb: "Henderson" })).toEqual(["1", "4"]);
    expect(ids({ street: "Main Road" })).toEqual(["3"]);
    expect(ids({ street: "Gardner Avenue" }, { ...ctx, addresses: undefined })).toEqual([]);
  });
  it("best option, fits 3-bed / 2-bed, crane (best option's), priority area, do-not-knock, has lead", () => {
    expect(ids({ best: "3bed" })).toEqual(["1", "3"]);
    expect(ids({ best: "2bed" })).toEqual(["2"]);
    expect(ids({ fits3: "yes" })).toEqual(["1", "3"]);
    expect(ids({ fits3: "no" })).toEqual(["2", "4"]);
    expect(ids({ fits2: "no" })).toEqual(["3", "4"]);
    expect(ids({ crane: "yes" })).toEqual(["3"]);
    expect(ids({ crane: "no" })).toEqual(["1", "2", "4"]);
    expect(ids({ crane: "yes" }, {})).toEqual(["2", "3"]); // without numbers: either option needs a crane
    expect(ids({ ipa: "yes" })).toEqual(["2"]);
    expect(ids({ dnk: "yes" })).toEqual(["3"]);
    expect(ids({ dnk: "no" })).toEqual(["1", "2", "4"]);
    expect(ids({ lead: "yes" })).toEqual(["2"]);
  });
  it("ranges: net, rent, all-in cost on the best option; site m2; sites without a figure drop out", () => {
    const n1 = metrics.get("1")!.net!;
    expect(ids({ net_min: String(Math.floor(n1)) })).toContain("1");
    expect(ids({ net_min: String(Math.ceil(n1) + 1) })).not.toContain("1");
    expect(ids({ net_max: "100000" })).toEqual(["1", "2", "3"]);
    expect(ids({ rent_min: "700", rent_max: "1000" })).toEqual(["3"]);
    const c2 = metrics.get("2")!.cost!;
    expect(ids({ cost_max: String(Math.ceil(c2)) })).toEqual(["2"]);
    expect(ids({ m2_min: "500", m2_max: "800" })).toEqual(["1", "2"]);
    expect(ids({ m2_min: "abc" })).toEqual(["1", "2", "3", "4"]); // not a number: ignored
  });
  it("status, closer (effective: direct or via territory, 'none'), territory ('none')", () => {
    expect(ids({ status: "new,knocked" })).toEqual(["1", "3", "4"]);
    expect(ids({ closer: "C1" })).toEqual(["1"]);
    expect(ids({ closer: "C2" })).toEqual(["3"]); // from territory T2
    expect(ids({ closer: "none" })).toEqual(["2", "4"]);
    expect(ids({ closer: "none,C2" })).toEqual(["2", "3", "4"]);
    expect(ids({ territory: "none" })).toEqual(["2", "4"]);
    expect(ids({ territory: "T1,T2" })).toEqual(["1", "3"]);
  });
  it("lead source, never knocked, tags (any of, any case)", () => {
    expect(ids({ source: "qr" })).toEqual(["1"]);
    expect(ids({ source: "door,ad" })).toEqual(["3"]);
    expect(ids({ never: "1" })).toEqual(["1", "2", "4"]);
    expect(ids({ tags: "dog" })).toEqual(["1", "3"]);
    expect(ids({ tags: "elderly owner,cat" })).toEqual(["3"]);
  });
  it("last activity date range", () => {
    expect(ids({ from: "2025-12-22" })).toEqual(["2", "3"]);
    expect(ids({ from: "2025-12-23" })).toEqual(["3"]);
    expect(ids({ to: "2025-12-22" })).toEqual(["2"]);
    expect(ids({ to: "2025-12-01" })).toEqual([]);
  });
  it("combines filters (AND across keys, OR within a multi-value key)", () => {
    expect(ids({ area: "Henderson", tier: "1", tags: "dog", never: "1" })).toEqual(["1"]);
    expect(ids({ suburb: "Henderson,Glendene", fits3: "yes", crane: "no" })).toEqual(["1"]);
    expect(ids({ status: "new", street: "Gardner Avenue", best: "3bed" })).toEqual(["1"]);
  });
});

describe("filter URL round-trip", () => {
  it("parses every key, drops empties and unknowns, tidies multi values", () => {
    const sp = new URLSearchParams("tier=tier1&suburb=Henderson,%20Glendene,&street=Gardner%20Avenue&net_min=50&never=1&zzz=1&area=&view=list&sort=net:desc");
    const f = parseFilters(sp);
    expect(f).toEqual({ tier: "1", suburb: "Henderson,Glendene", street: "Gardner Avenue", net_min: "50", never: "1" });
  });
  it("filters -> params -> filters is lossless for every key", () => {
    const all = Object.fromEntries(FILTER_KEYS.map((k, i) => [k, k === "tier" ? "2" : k === "door_over" ? "6m" : `v${i}`])) as MapFilters;
    const back = parseFilters(new URLSearchParams(filtersToParams(all).toString()));
    expect(back).toEqual(all);
  });
  it("keeps other params when writing into an existing query", () => {
    const p = filtersToParams({ tier: "1" }, new URLSearchParams("view=list&site=X"));
    expect(p.toString()).toBe("view=list&site=X&tier=1");
  });
  it("counts active filters (a min/max pair and a date range count once)", () => {
    expect(activeFilterCount({})).toBe(0);
    expect(activeFilterCount({ tier: "1", net_min: "1", net_max: "9", from: "2025-01-01", to: "2025-02-01", suburb: "A,B" })).toBe(4);
  });
});

describe("csv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(toCsv([{ a: 'x,"y"', b: 1 }, { a: "line\nbreak" }])).toBe('a,b\n"x,""y""",1\n"line\nbreak",\n');
  });
});
