import { describe, expect, it } from "vitest";
import { applyFilters, parsePoints } from "../lib/points";
import { toCsv } from "../lib/csv";

const raw = [
  ["1", -36.8, 174.6, 1, "new", "T1", "C1", "Henderson", "Henderson", true, false, false, false, false, null, 700, 800, 600, true],
  ["2", -36.8, 174.6, 2, "lead", null, null, "Central", "Grey Lynn", false, true, false, true, false, 1766361600, 500, null, 650, true],
];
describe("map filters", () => {
  const pts = parsePoints(raw);
  it("parses the compact payload", () => {
    expect(pts[1]).toMatchObject({ id: "2", tier: 2, crane3: true, hasLead: true, rent3: null, rent2: 650 });
  });
  it("filters by each field", () => {
    expect(applyFilters(pts, { tier: "tier1" }).map((p) => p.id)).toEqual(["1"]);
    expect(applyFilters(pts, { suburb: "grey lynn" }).map((p) => p.id)).toEqual(["2"]);
    expect(applyFilters(pts, { territory: "none" }).map((p) => p.id)).toEqual(["2"]);
    expect(applyFilters(pts, { crane: "yes" }).map((p) => p.id)).toEqual(["2"]);
    expect(applyFilters(pts, { fits3: "yes", lead: "no" }).map((p) => p.id)).toEqual(["1"]);
    expect(applyFilters(pts, { from: "2025-12-22" }).map((p) => p.id)).toEqual(["2"]);
    expect(applyFilters(pts, { to: "2025-12-01" })).toEqual([]);
  });
});
describe("csv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(toCsv([{ a: 'x,"y"', b: 1 }, { a: "line\nbreak" }])).toBe('a,b\n"x,""y""",1\n"line\nbreak",\n');
  });
});
