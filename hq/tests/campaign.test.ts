import { describe, expect, it } from "vitest";
import { activeFilterCount, ageCutoff, applyFilters, parseAge, parseFilters, parsePoints, type MapFilters } from "../lib/points";
import { buildRows, rowsToCsv, sortRows, whyTier2Text } from "../lib/listColumns";
import {
  ageText, campaignSort, campaignTier, describeFilters, describeSort, doorCutoffDate, inActiveCampaign, isActiveCampaign, splitCampaign,
} from "../lib/campaign";

const NOW = Date.parse("2026-12-29T00:00:00Z");
const day = 86400;
const at = (daysAgo: number) => Math.floor(NOW / 1000) - daysAgo * day;
// 0 id .. 23 tags, 24 t2_reason, 25 t2_fail_count, 26 last door (epoch s)
const P = (id: string, tier: 1 | 2, status: string, territory: string | null, t2: string | null, fails: number | null, door: number | null, lat = -36.88, lng = 174.6) =>
  [id, lat, lng, tier, status, territory, null, "Henderson", "Henderson", true, false, false, false, false, door, 600, 700, 600, true, false, "both", 50, 50, [], t2, fails, door];
const pts = parsePoints([
  P("a", 1, "no_answer", null, null, null, at(400), -36.88, 174.60),     // knocked 13 months ago
  P("b", 2, "not_now", "T1", "coverage", 3, at(200), -36.88, 174.61),   // ~6.5 months ago
  P("c", 2, "renting_landlord_pack", "T2", "slope", 1, at(30), -36.88, 174.62), // a month ago
  P("d", 2, "new", null, null, null, null, -36.89, 174.70),               // Tier 2, reason not worked out yet, never knocked
  P("e", 2, "not_now", "T3", "coverage", 1, null, -36.89, 174.71),        // never knocked
  P("f", 1, "flyer_delivered", null, null, null, null, -36.89, 174.72),   // flyer only: never knocked
]);
const ids = (f: MapFilters) => applyFilters(pts, f, { now: NOW }).map((p) => p.id);

describe("map_points indexes 24-26", () => {
  it("parses Why Tier 2 and last door contact; nulls stay null", () => {
    expect(pts[1]).toMatchObject({ t2: "coverage", t2fails: 3, lastDoor: at(200) });
    expect(pts[3]).toMatchObject({ t2: null, t2fails: null, lastDoor: null });
    expect(parsePoints([P("x", 1, "new", null, null, null, null).slice(0, 24)])[0]).toMatchObject({ t2: null, t2fails: null, lastDoor: null });
  });
});

describe("last knocked filter", () => {
  it("parses ages: n days or n calendar months", () => {
    expect(parseAge("6m")).toEqual({ n: 6, unit: "m" });
    expect(parseAge(" 90 D ")).toEqual({ n: 90, unit: "d" });
    expect(parseAge("6 weeks")).toBeNull();
    expect(parseAge("")).toBeNull();
    expect(new Date(ageCutoff("6m", NOW)! * 1000).toISOString().slice(0, 10)).toBe("2026-06-29");
    expect(ageCutoff("10d", NOW)).toBe(at(10));
    expect(ageCutoff("x", NOW)).toBeNull();
    expect(ageText("1m")).toBe("1 month");
    expect(ageText("90d")).toBe("90 days");
    expect(doorCutoffDate({ door_over: "6m" }, NOW)!.toISOString().slice(0, 10)).toBe("2026-06-29");
  });
  it("more than N months/days ago, optionally or never; never alone", () => {
    expect(ids({ door_over: "6m" })).toEqual(["a", "b"]);
    expect(ids({ door_over: "12m" })).toEqual(["a"]);
    expect(ids({ door_over: "20d" })).toEqual(["a", "b", "c"]);
    expect(ids({ door_over: "6m", door_never: "1" })).toEqual(["a", "b", "d", "e", "f"]);
    expect(ids({ door_never: "1" })).toEqual(["d", "e", "f"]); // a flyer drop isn't a knock
  });
  it("the owner's example: not now / no answer / renting, last knocked over 6 months ago", () => {
    expect(ids({ status: "not_now,no_answer,renting_landlord_pack", door_over: "6m" })).toEqual(["a", "b"]);
    expect(ids({ status: "not_now,no_answer,renting_landlord_pack", door_over: "6m", door_never: "1" })).toEqual(["a", "b", "e"]);
  });
  it("URL: bad ages are dropped, good ones tidied; counts as one filter", () => {
    expect(parseFilters(new URLSearchParams("door_over=6%20M&door_never=1"))).toEqual({ door_over: "6m", door_never: "1" });
    expect(parseFilters(new URLSearchParams("door_over=soon"))).toEqual({});
    expect(activeFilterCount({ door_over: "6m", door_never: "1", t2: "slope", t2_max: "2" })).toBe(2);
  });
});

describe("Why Tier 2 filter and column", () => {
  it("reasons (multi), 'not worked out yet', and fails at most N", () => {
    expect(ids({ t2: "coverage" })).toEqual(["b", "e"]);
    expect(ids({ t2: "coverage,slope" })).toEqual(["b", "c", "e"]);
    expect(ids({ t2: "unknown" })).toEqual(["d"]); // Tier 1 sites never match
    expect(ids({ t2_max: "1" })).toEqual(["c", "e"]);
    expect(ids({ t2: "coverage", t2_max: "2" })).toEqual(["e"]);
    expect(parseFilters({ t2: "slope, coverage," })).toEqual({ t2: "slope,coverage" });
  });
  it("shows the label, plus the count when more than one rule fails; sorts and exports", () => {
    expect(whyTier2Text({ t2: "coverage", t2fails: 3 })).toBe("Coverage over 45% · fails 3");
    expect(whyTier2Text({ t2: "slope", t2fails: 1 })).toBe("Slope steeper than 1:8");
    expect(whyTier2Text({ t2: null, t2fails: null })).toBeNull();
    expect(whyTier2Text({ t2: "bogus", t2fails: 2 })).toBeNull();
    const rows = buildRows(pts, { now: NOW });
    expect(rows[1]).toMatchObject({ t2: "coverage", t2fails: 3, door: at(200) });
    expect(sortRows(rows, [{ key: "t2", dir: "asc" }]).map((r) => r.id)).toEqual(["e", "b", "c", "a", "d", "f"]);
    expect(rowsToCsv(rows.slice(1, 2), ["t2", "door"])).toBe("Why Tier 2,Last knocked\nCoverage over 45% · fails 3,2026-06-12\n");
  });
});

describe("campaign helpers", () => {
  const camps = [
    { id: "live", end_date: null }, { id: "ends-today", end_date: "2026-12-29" }, { id: "ended", end_date: "2026-12-28" },
  ];
  const terrs = [{ id: "T1", campaign_id: "live" }, { id: "T2", campaign_id: "ended" }, { id: "T3", campaign_id: "ends-today" }, { id: "T4", campaign_id: null }];
  it("a campaign is live with no end date or one today or later", () => {
    expect(camps.map((c) => isActiveCampaign(c, "2026-12-29"))).toEqual([true, true, false]);
  });
  it("finds sites already in another live campaign", () => {
    expect([...inActiveCampaign(pts, terrs, camps, "2026-12-29")].sort()).toEqual(["b", "e"]);
  });
  it("tier from the filter", () => {
    expect(campaignTier({ tier: "1" })).toBe("tier1");
    expect(campaignTier({ tier: "2" })).toBe("tier2");
    expect(campaignTier({})).toBe("all");
  });
  it("splits into balanced territories, west to east, closers in order then unassigned", () => {
    const t = splitCampaign(pts, 2, "Henderson Jan", ["c1"]);
    expect(t.map((x) => x.name)).toEqual(["Henderson Jan 1", "Henderson Jan 2"]);
    expect(t.map((x) => x.site_ids.length)).toEqual([3, 3]);
    expect(t[0].site_ids.sort()).toEqual(["a", "b", "c"]);
    expect(t.map((x) => x.closer_id)).toEqual(["c1", null]);
    expect(t[0].polygon.type).toBe("Polygon");
    expect(splitCampaign([], 3, "X", [])).toEqual([]);
    expect(splitCampaign(pts, 10, "X", []).length).toBe(6); // never more territories than sites
  });
  it("describes the filter and sort in words (stored on the campaign, so every site is explainable)", () => {
    expect(describeFilters({ status: "not_now,no_answer,renting_landlord_pack", door_over: "6m", door_never: "1", tier: "1", dnk: "no" })).toEqual([
      "Tier 1", "OK to knock (do-not-knock sites left out)", "Status: Not now, No answer, Renting · landlord pack",
      "Last knocked more than 6 months ago, or never knocked",
    ]);
    expect(describeFilters({ t2: "coverage,unknown", t2_max: "2", net_min: "100", closer: "u1,none" }, { closer: new Map([["u1", "Aroha"]]) })).toEqual([
      "Net $/wk at least $100", "Closer: Aroha, none", "Why Tier 2: Coverage over 45%, not worked out yet", "Fails at most 2 Tier 1 rules",
    ]);
    expect(describeFilters({})).toEqual([]);
    expect(describeSort("score:desc")).toBe("Deal score (highest first)");
    expect(describeSort("score:desc,door:asc")).toBe("Deal score (highest first), then Last knocked (lowest first)");
    expect(describeSort(null)).toBe("");
    expect(campaignSort({ sort: "score:desc" })).toEqual([{ key: "score", dir: "desc" }]);
  });
});
