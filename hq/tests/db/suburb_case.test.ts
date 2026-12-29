/**
 * Suburb names in capitals are stored in title case (migration 16), and the address follows.
 */
import { describe, expect, it } from "vitest";
import { useTestDb } from "./harness";

const h = useTestDb("suburb_case");

describe("suburb case", () => {
  it("an all-capitals suburb takes the spelling already used, and the address follows", async () => {
    await h.db.query("update sites set suburb = 'Mount Roskill' where site_id = 'A1'");
    await h.db.query("update sites set suburb = 'MOUNT ROSKILL', address = '5 Smith Road MOUNT ROSKILL 1041' where site_id = 'A2'");
    const r = (await h.db.query("select suburb, address, search_key, street_name from sites where site_id = 'A2'")).rows[0];
    expect(r.suburb).toBe("Mount Roskill");
    expect(r.address).toBe("5 Smith Road Mount Roskill 1041");
    expect(r.street_name).toBe("Smith Road");
    const pt = (await h.db.query("select suburb, short_address from site_points where site_id = 'A2'")).rows[0];
    expect(pt.suburb).toBe("Mount Roskill");
  });
  it("a new all-capitals suburb becomes title case; mixed case is left alone", async () => {
    expect((await h.db.query("select hq_suburb_case('AUCKLAND AIRPORT') s")).rows[0].s).toBe("Auckland Airport");
    expect((await h.db.query("select hq_suburb_case('St Johns') s")).rows[0].s).toBe("St Johns");
    expect((await h.db.query("select hq_suburb_case('McLaren Park') s")).rows[0].s).toBe("McLaren Park");
  });
  it("only whole suburb words in the address change", async () => {
    expect((await h.db.query("select hq_address_suburb_case('1 Howick Street HOWICK 2014', 'HOWICK', 'Howick') a")).rows[0].a)
      .toBe("1 Howick Street Howick 2014");
    expect((await h.db.query("select hq_address_suburb_case('1 HOWICKS Lane HOWICK', 'HOWICK', 'Howick') a")).rows[0].a)
      .toBe("1 HOWICKS Lane Howick");
  });
});
