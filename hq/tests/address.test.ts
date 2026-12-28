import { describe, expect, it } from "vitest";
import { houseNumber, normaliseAddress, normalisePhone, shortAddress, streetOf, withoutNumber } from "../lib/address";

describe("normaliseAddress", () => {
  it("expands street-type abbreviations", () => {
    expect(normaliseAddress("30 Gardner Ave")).toBe("30 gardner avenue");
    expect(normaliseAddress("12 Smith St")).toBe("12 smith street");
    expect(normaliseAddress("5 Great North Rd")).toBe("5 great north road");
    for (const [a, b] of [["Dr", "drive"], ["Pl", "place"], ["Cres", "crescent"], ["Tce", "terrace"], ["Cl", "close"], ["Hwy", "highway"],
      ["Pde", "parade"], ["Ln", "lane"], ["Ct", "court"], ["Gr", "grove"], ["Blvd", "boulevard"], ["Esp", "esplanade"]])
      expect(normaliseAddress(`1 Kauri ${a}`)).toBe(`1 kauri ${b}`);
    expect(normaliseAddress("4 Mt Eden Rd")).toBe("4 mount eden road");
    expect(normaliseAddress("4 Ave. Rd.")).toBe("4 avenue road");
  });
  it("treats 2/14, 2-14 and Unit 2 14 alike", () => {
    const want = "2 14 gardner avenue";
    expect(normaliseAddress("2/14 Gardner Avenue")).toBe(want);
    expect(normaliseAddress("2-14 Gardner Avenue")).toBe(want);
    expect(normaliseAddress("Unit 2 14 Gardner Avenue")).toBe(want);
    expect(normaliseAddress("Flat 2, 14 Gardner Ave")).toBe(want);
    expect(normaliseAddress("unit 2/14 gardner ave")).toBe(want);
  });
  it("keeps 'Flat' when it is a name (Flat Bush)", () => {
    expect(normaliseAddress("71 Flat Bush Road Otara")).toBe("71 flat bush road otara");
  });
  it("drops a trailing Auckland and postcode, punctuation and macrons", () => {
    expect(normaliseAddress("30 Gardner Avenue, New Lynn, Auckland 0600")).toBe("30 gardner avenue new lynn");
    expect(normaliseAddress("14 Pelican Lane Unsworth Heights 0632")).toBe("14 pelican lane unsworth heights");
    expect(normaliseAddress("3 Māngere Road")).toBe("3 mangere road");
    expect(normaliseAddress("  12   Smith   ST.  ")).toBe("12 smith street");
  });
  it("leaves typos alone (the trigram match deals with them)", () => {
    expect(normaliseAddress("30 Gardnr Ave")).toBe("30 gardnr avenue");
  });
});

describe("streetOf", () => {
  it("drops the number and the suburb", () => {
    expect(streetOf("2/14 Gardner Avenue New Lynn Auckland 0600", "New Lynn")).toBe("Gardner Avenue");
    expect(streetOf("2/14 Gardner Avenue New Lynn Auckland 0600")).toBe("Gardner Avenue");
    expect(streetOf("2/14 Gardner Avenue, New Lynn")).toBe("Gardner Avenue");
    expect(streetOf("3-7 Harvest Drive Henderson")).toBe("Harvest Drive");
    expect(streetOf("103G Glengarry Road Glen Eden")).toBe("Glengarry Road");
    expect(streetOf("Unit 2 14 Gardner Avenue New Lynn")).toBe("Gardner Avenue");
  });
  it("copes with Saint / Mount names and type words inside the name", () => {
    expect(streetOf("227 St Heliers Bay Road St Heliers Auckland 1071")).toBe("St Heliers Bay Road");
    expect(streetOf("72 Hillside Road Mount Wellington Auckland 1062")).toBe("Hillside Road");
    expect(streetOf("384-386 Ellerslie-Panmure Highway Mount Wellington Auckland 1060")).toBe("Ellerslie-Panmure Highway");
    expect(streetOf("12 Butler Stoney Crescent Silverdale 0932")).toBe("Butler Stoney Crescent");
  });
  it("uses the suburb when given (exact), heuristics otherwise", () => {
    expect(streetOf("13 Green Lane East Remuera Auckland 1050", "Remuera")).toBe("Green Lane East");
    expect(streetOf("25 Manor Park Pakuranga Auckland 2010", "Pakuranga")).toBe("Manor Park");
    expect(streetOf("71 Flat Bush Road Otara Auckland 2023", "Otara")).toBe("Flat Bush Road");
    expect(streetOf("122 Waipuna Road East PANMURE 1060", "Panmure")).toBe("Waipuna Road East");
    expect(streetOf("5 Great North Road East")).toBe("Great North Road East");
  });
  it("expands an abbreviated type word", () => {
    expect(streetOf("30 Gardner Ave")).toBe("Gardner Avenue");
    expect(streetOf("30 Gardner Ave, New Lynn")).toBe("Gardner Avenue");
  });
});

describe("helpers", () => {
  it("shortAddress / houseNumber / withoutNumber", () => {
    expect(shortAddress("16 Hope Place Otara Auckland 2023", "Otara")).toBe("16 Hope Place");
    expect(shortAddress("16 Hope Place Otara Auckland 2023")).toBe("16 Hope Place Otara");
    expect(houseNumber("2/14 Gardner Avenue New Lynn")).toBe("2/14");
    expect(houseNumber("Unit 2 14 Gardner Avenue")).toBe("2 14");
    expect(withoutNumber("2 14 gardner avenue")).toBe("gardner avenue");
  });
  it("normalisePhone", () => {
    expect(normalisePhone("+64 21 123 4567")).toBe("0211234567");
    expect(normalisePhone("0064 9 555 0123")).toBe("095550123");
    expect(normalisePhone("(09) 555-0123")).toBe("095550123");
    expect(normalisePhone("021 123 4567")).toBe("0211234567");
  });
});
