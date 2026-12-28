import { describe, expect, it } from "vitest";
import { shortRentSource } from "../lib/templates/common";

// Every source format in granny-site-finder/output/auckland_tier1_tier2_deduped.csv (rent_3bed_source, rent_2bed_source)
// and the live sites table, plus the single-SA2 form the rents stage can write.
describe("shortRentSource", () => {
  it("pooled, one named SA2, houses", () => {
    const src = "pooled: House 3-bed, Grey Lynn West, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep), pooled bond-weighted over 4 cells";
    expect(shortRentSource(src, "130100 Grey Lynn West")).toEqual({ short: "Grey Lynn West · 3-bed houses · Oct 25–Sep 26", full: src });
  });
  it("pooled, one named SA2, all dwelling types", () => {
    const src = "pooled: ALL 2-bed, Saint Heliers North, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep), pooled bond-weighted over 4 cells";
    expect(shortRentSource(src)?.short).toBe("Saint Heliers North · 2-bed homes · Oct 25–Sep 26");
  });
  it("pooled over SA2s within a radius: names the site's SA2 + nearby", () => {
    const src = "pooled: House 3-bed, 16 SA2s within 1500 m, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep), pooled bond-weighted over 16 cells";
    expect(shortRentSource(src, "128500 Glen Eden Central")?.short).toBe("Glen Eden Central + nearby · 3-bed houses · Oct 25–Sep 26");
    expect(shortRentSource("pooled: ALL 2-bed, 10 SA2s within 1500 m, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep), pooled bond-weighted over 13 cells", "Henderson North")?.short)
      .toBe("Henderson North + nearby · 2-bed homes · Oct 25–Sep 26");
  });
  it("radius without the site's SA2 falls back to a count", () => {
    expect(shortRentSource("pooled: ALL 2-bed, 10 SA2s within 1500 m, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep), pooled bond-weighted over 13 cells")?.short)
      .toBe("10 nearby areas · 2-bed homes · Oct 25–Sep 26");
  });
  it("single SA2 (not pooled)", () => {
    const src = "SA2: House 3-bed, Henderson North, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)";
    expect(shortRentSource(src, "124700 Henderson North")).toEqual({ short: "Henderson North · 3-bed houses · Oct 25–Sep 26", full: src });
  });
  it("one quarter, with and without month names", () => {
    expect(shortRentSource("SA2: House 3-bed, Henderson North, Q4 2025 (Oct-Dec)")?.short).toBe("Henderson North · 3-bed houses · Oct–Dec 25");
    expect(shortRentSource("SA2: House 2-bed, Henderson North, Q1 2026")?.short).toBe("Henderson North · 2-bed houses · Jan–Mar 26");
  });
  it("unavailable", () => {
    const src = "unavailable: fewer than 30 bonds for 3-bed (House/ALL) near SA2 157400 Maraetai even over 4 quarters; enter a manual rent";
    expect(shortRentSource(src)).toEqual({ short: "No rent figure · too few 3-bed bonds near Maraetai", full: src });
    expect(shortRentSource("unavailable: fewer than 30 bonds for 2-bed (House/ALL) near SA2 113800 Silverdale Central (Auckland) even over 4 quarters; enter a manual rent")?.short)
      .toBe("No rent figure · too few 2-bed bonds near Silverdale Central (Auckland)");
  });
  it("empty and unknown formats", () => {
    expect(shortRentSource(null)).toBeNull();
    expect(shortRentSource("  ")).toBeNull();
    expect(shortRentSource("manual")).toEqual({ short: "manual", full: "manual" });
    const long = "manual: entered by the office after a valuation from a local property manager in December";
    expect(shortRentSource(long)?.short).toMatch(/…$/);
    expect(shortRentSource(long)!.short.length).toBeLessThanOrEqual(60);
  });
  it("every source in the scanner output gets a short form of at most 80 characters", async () => {
    const fs = await import("node:fs");
    const file = new URL("../../granny-site-finder/output/auckland_tier1_tier2_deduped.csv", import.meta.url);
    if (!fs.existsSync(file)) return;
    const lines = fs.readFileSync(file, "utf8").split("\n");
    const head = lines[0].split(",");
    const cols = ["rent_3bed_source", "rent_2bed_source", "sa2"].map((c) => head.indexOf(c));
    const seen = new Set<string>();
    for (const line of lines.slice(1, 20000)) {
      const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "")) ?? [];
      for (const i of cols.slice(0, 2)) {
        const src = cells[i];
        if (!src || seen.has(src)) continue;
        seen.add(src);
        const r = shortRentSource(src, cells[cols[2]])!;
        expect(r.short.length, src).toBeLessThanOrEqual(80);
        expect(r.short, src).not.toMatch(/pooled|bond-weighted|SA2s within|\(Oct/);
      }
    }
    expect(seen.size).toBeGreaterThan(0);
  });
});
