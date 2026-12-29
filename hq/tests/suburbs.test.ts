import { describe, expect, it } from "vitest";
import { titleCase, uniqueSuburbs } from "../lib/address";

describe("suburb names", () => {
  it("merges names that differ only in capitals, keeping the normal spelling", () => {
    expect(uniqueSuburbs(["PUKEKOHE", "Pukekohe", "Ardmore", "ARDMORE", "Albany", null, "MCLAREN PARK", "McLaren Park"]))
      .toEqual(["Albany", "Ardmore", "McLaren Park", "Pukekohe"]);
  });
  it("title-cases a name only seen in capitals", () => {
    expect(uniqueSuburbs(["AUCKLAND AIRPORT"])).toEqual(["Auckland Airport"]);
    expect(titleCase("MĀNGERE BRIDGE")).toBe("Māngere Bridge");
    expect(titleCase("O'NEILLS POINT")).toBe("O'Neills Point");
  });
});
