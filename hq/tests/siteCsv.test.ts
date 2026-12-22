import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { columnName, mapRows, parseCsv } from "../lib/siteCsv";

describe("site CSV import", () => {
  it("maps columns", () => {
    expect(columnName("3bed_clearance_m")).toBe("clearance_m_3bed");
    expect(columnName("2bed_fits")).toBe("fits_2bed");
    expect(columnName("status")).toBe("rules_status");
    expect(columnName("rent_3bed_median")).toBe("rent_3bed_median");
  });
  it("parses quotes, commas and types", () => {
    const rows = mapRows(parseCsv('site_id,address,3bed_fits,3bed_crane_needed,rank,site_m2\n1,"1 A St, B",True,,3.0,512.5\n'));
    expect(rows).toEqual([{ site_id: "1", address: "1 A St, B", fits_3bed: true, crane_needed_3bed: null, rank: 3, site_m2: 512.5 }]);
  });
  it("every CSV column has a matching sites column", () => {
    const csv = path.join(__dirname, "../../granny-site-finder/output/auckland_tier1_tier2_deduped.csv");
    const sql = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261222000001_schema.sql"), "utf8");
    const block = sql.slice(sql.indexOf("create table public.sites"), sql.indexOf("-- campaign fields"));
    const head = fs.readFileSync(csv, "utf8").split("\n")[0].split(",").map(columnName);
    for (const c of head) expect(block, c).toMatch(new RegExp(`\\b${c}\\b`));
  });
});
