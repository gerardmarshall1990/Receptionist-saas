import { describe, expect, it } from "vitest";
import { addWorkingDays, coolingOff, easterSunday, isWorkingDay, nzHolidays } from "../lib/holidays";

const days = (y: number) => Object.fromEntries(nzHolidays(y).map((h) => [h.name, h.day]));

describe("NZ public holidays (Auckland)", () => {
  it("2026", () => {
    expect(days(2026)).toEqual({
      "New Year's Day": "2026-01-01", "Day after New Year's Day": "2026-01-02", "Auckland Anniversary Day": "2026-01-26",
      "Waitangi Day": "2026-02-06", "Good Friday": "2026-04-03", "Easter Monday": "2026-04-06", "Anzac Day (observed)": "2026-04-27",
      "King's Birthday": "2026-06-01", Matariki: "2026-07-10", "Labour Day": "2026-10-26", "Christmas Day": "2026-12-25",
      "Boxing Day (observed)": "2026-12-28",
    });
  });
  it("2027: Mondayised New Year, Waitangi, Anzac, Christmas and Boxing Day; Anniversary on 1 Feb", () => {
    expect(days(2027)).toEqual({
      "New Year's Day": "2027-01-01", "Day after New Year's Day (observed)": "2027-01-04", "Auckland Anniversary Day": "2027-02-01",
      "Waitangi Day (observed)": "2027-02-08", "Good Friday": "2027-03-26", "Easter Monday": "2027-03-29", "Anzac Day (observed)": "2027-04-26",
      "King's Birthday": "2027-06-07", Matariki: "2027-06-25", "Labour Day": "2027-10-25",
      "Christmas Day (observed)": "2027-12-27", "Boxing Day (observed)": "2027-12-28",
    });
  });
  it("2028: New Year on a Saturday → Mon 3 and Tue 4 Jan", () => {
    const d = days(2028);
    expect(d["New Year's Day (observed)"]).toBe("2028-01-03");
    expect(d["Day after New Year's Day (observed)"]).toBe("2028-01-04");
    expect(d["Auckland Anniversary Day"]).toBe("2028-01-31");
    expect(d["Waitangi Day (observed)"]).toBe("2028-02-07");
    expect(d["Anzac Day"]).toBe("2028-04-25");
    expect(d.Matariki).toBe("2028-07-14");
    expect(d["Labour Day"]).toBe("2028-10-23");
    expect([d["Good Friday"], d["Easter Monday"]]).toEqual(["2028-04-14", "2028-04-17"]);
  });
  it("Christmas on a Sunday: Boxing Day Monday, Christmas observed Tuesday (2022)", () => {
    const d = days(2022);
    expect(d["Boxing Day"]).toBe("2022-12-26");
    expect(d["Christmas Day (observed)"]).toBe("2022-12-27");
  });
  it("Easter and Matariki dates", () => {
    expect([2024, 2025, 2026, 2030].map(easterSunday)).toEqual(["2024-03-31", "2025-04-20", "2026-04-05", "2030-04-21"]);
    expect(nzHolidays(2029).find((h) => h.name === "Matariki")!.day).toBe("2029-07-06");
    expect(() => nzHolidays(2060)).toThrow(/Matariki/);
  });
});

describe("working days and cooling-off", () => {
  it("skips weekends and holidays; the start day doesn't count", () => {
    expect(isWorkingDay("2026-12-28")).toBe(false);          // Boxing Day observed
    expect(isWorkingDay("2026-12-29")).toBe(true);
    expect(addWorkingDays("2026-12-29", 5)).toBe("2027-01-07");  // Wed 30, Thu 31, (1 Jan, Sat, Sun, 4 Jan) Tue 5, Wed 6, Thu 7
    expect(addWorkingDays("2026-07-07", 5)).toBe("2026-07-15");  // Matariki Fri 10 Jul skipped
    expect(addWorkingDays("2027-01-27", 5)).toBe("2027-02-04");  // Thu, Fri, (Anniversary Mon 1 Feb) Tue, Wed, Thu
    expect(addWorkingDays("2026-04-01", 2)).toBe("2026-04-07");  // Good Friday, weekend, Easter Monday
    expect(addWorkingDays("2026-05-01", 0)).toBe("2026-05-01");
  });
  it("cooling-off is active through the last day and counts the working days left", () => {
    expect(coolingOff("2026-12-29", 5, "2026-12-29")).toEqual({ until: "2027-01-07", active: true, left: 5 });
    expect(coolingOff("2026-12-29", 5, "2027-01-07")).toMatchObject({ active: true, left: 0 });
    expect(coolingOff("2026-12-29", 5, "2027-01-08")).toMatchObject({ active: false, left: 0 });
  });
});
