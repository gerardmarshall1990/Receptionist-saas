/** Pipeline board logic (lib/pipeline.ts): columns, card order, days-in-stage text, allowed moves incl. cooling-off. */
import { describe, expect, it } from "vitest";
import { ageLine, coolingRuns, daysLabel, daysSince, filterDeals, groupByStage, moveCheck, moved, stageLimit, type BoardDeal } from "../lib/pipeline";
import { DEAL_STAGES } from "../lib/types";

const deal = (p: Partial<BoardDeal>): BoardDeal => ({ id: "d", stage: "signed", address: "1 A St", suburb: "Henderson", product: "3bed", closer_id: "c1", closer: "Aroha",
  all_in_cost: 250000, our_fee: 10000, cooling_off_until: null, signed_at: null, entered_at: null, days: 0, limit: null, stuck: false, ...p });
const lines = { deal_alert_site_check_days: 5, deal_alert_finance_days: 7, deal_alert_approved_days: 10 };

describe("columns", () => {
  it("one column per stage in pipeline order, empty ones too, with counts, value, fees and stuck", () => {
    const cols = groupByStage([
      deal({ id: "a", stage: "site_check", all_in_cost: 200000, our_fee: 9000 }),
      deal({ id: "b", stage: "site_check", all_in_cost: 300000, our_fee: null, stuck: true, days: 6, limit: 5 }),
      deal({ id: "c", stage: "funded", all_in_cost: null }),
    ]);
    expect(cols.map((c) => c.stage)).toEqual([...DEAL_STAGES]);
    expect(cols.map((c) => c.label)).toEqual(["Signed", "Site check", "Finance submitted", "Approved", "Funded", "Delivered", "Cancelled"]);
    const sc = cols[1];
    expect([sc.count, sc.value, sc.fees, sc.stuck]).toEqual([2, 500000, 9000, 1]);
    expect(cols[4]).toMatchObject({ count: 1, value: 0 });
    expect(cols[0]).toMatchObject({ count: 0, deals: [] });
  });
  it("orders cards: stuck first (furthest over the line first), then longest in stage, then address", () => {
    const [, sc] = groupByStage([
      deal({ id: "fresh", stage: "site_check", days: 1, address: "9 Z St" }),
      deal({ id: "old", stage: "site_check", days: 4, address: "2 B St" }),
      deal({ id: "stuck1", stage: "site_check", days: 6, limit: 5, stuck: true }),
      deal({ id: "stuck3", stage: "site_check", days: 8, limit: 5, stuck: true }),
      deal({ id: "fresh2", stage: "site_check", days: 1, address: "10 A St" }),
    ]);
    expect(sc.deals.map((d) => d.id)).toEqual(["stuck3", "stuck1", "old", "fresh", "fresh2"]);   // "9 Z St" before "10 A St"
  });
  it("filters by closer (or none) and text", () => {
    const ds = [deal({ id: "a", closer_id: "c1" }), deal({ id: "b", closer_id: null, closer: null, address: "5 Kauri Rd" })];
    expect(filterDeals(ds, { closer: "c1" }).map((d) => d.id)).toEqual(["a"]);
    expect(filterDeals(ds, { closer: "none" }).map((d) => d.id)).toEqual(["b"]);
    expect(filterDeals(ds, { q: "kauri" }).map((d) => d.id)).toEqual(["b"]);
    expect(filterDeals(ds, { q: "aroha" }).map((d) => d.id)).toEqual(["a"]);
  });
});

describe("days in stage", () => {
  it("labels", () => {
    expect([daysLabel(0), daysLabel(1), daysLabel(12), daysLabel(null)]).toEqual(["Today", "1 day", "12 days", "—"]);
    expect(ageLine({ days: 6, limit: 5, stuck: true })).toEqual({ text: "Stuck · 6 days (limit 5)", tone: "stuck" });
    expect(ageLine({ days: 3, limit: 5, stuck: false })).toEqual({ text: "3 days in stage · limit 5", tone: "plain" });
    expect(ageLine({ days: 0, limit: null, stuck: false })).toEqual({ text: "In stage since today", tone: "plain" });
    expect(ageLine({ days: 40, limit: null, stuck: false }).text).toBe("40 days in stage");
  });
  it("counts whole days like deal_stage_age()", () => {
    const now = Date.parse("2026-12-29T12:00:00Z");
    expect(daysSince("2026-12-24T12:00:01Z", now)).toBe(4);
    expect(daysSince("2026-12-24T12:00:00Z", now)).toBe(5);
    expect(daysSince(null, now)).toBeNull();
  });
  it("alert lines per stage from Settings; a moved card starts at 0 days and isn't stuck", () => {
    expect(["signed", "site_check", "finance_submitted", "approved", "funded"].map((s) => stageLimit(s, lines))).toEqual([null, 5, 7, 10, null]);
    const m = moved(deal({ stage: "site_check", days: 9, limit: 5, stuck: true }), "finance_submitted", lines, new Date("2026-12-29T00:00:00Z"));
    expect(m).toMatchObject({ stage: "finance_submitted", days: 0, stuck: false, limit: 7, entered_at: "2026-12-29T00:00:00.000Z" });
  });
});

describe("allowed moves", () => {
  const today = "2027-01-05";
  it("any stage to any other when no cooling-off runs; not onto itself", () => {
    const d = deal({ stage: "approved" });
    for (const s of DEAL_STAGES) expect(moveCheck(d, s, today).ok).toBe(s !== "approved");
    expect(moveCheck(d, "nonsense", today)).toEqual({ ok: false, reason: "Unknown stage" });
  });
  it("during cooling-off only signed, site check and cancelled, from signed or site check, with the dates in the reason", () => {
    for (const stage of ["signed", "site_check"]) {
      const d = deal({ stage, cooling_off_until: "2027-01-06" });
      const ok = DEAL_STAGES.filter((s) => moveCheck(d, s, today).ok);
      expect(ok).toEqual(["signed", "site_check", "cancelled"].filter((s) => s !== stage));
      expect(moveCheck(d, "finance_submitted", today).reason).toBe("Cooling-off until Wed 6 Jan: it can move to Finance submitted from Thu 7 Jan");
    }
    // the last cooling-off day is still blocked, the next day isn't
    expect(moveCheck(deal({ cooling_off_until: "2027-01-06" }), "finance_submitted", "2027-01-06").ok).toBe(false);
    expect(moveCheck(deal({ cooling_off_until: "2027-01-06" }), "finance_submitted", "2027-01-07").ok).toBe(true);
    // a cancelled deal can't be revived straight into finance during cooling-off either (the trigger checks any move)
    expect(moveCheck(deal({ stage: "cancelled", cooling_off_until: "2027-01-06" }), "approved", today).ok).toBe(false);
  });
  it("the cooling-off badge shows on signed and site-check deals until the day after", () => {
    expect(coolingRuns(deal({ cooling_off_until: "2027-01-06" }), today)).toBe(true);
    expect(coolingRuns(deal({ stage: "site_check", cooling_off_until: "2027-01-06" }), today)).toBe(true);
    expect(coolingRuns(deal({ stage: "cancelled", cooling_off_until: "2027-01-06" }), today)).toBe(false);
    expect(coolingRuns(deal({ cooling_off_until: "2027-01-04" }), today)).toBe(false);
  });
});
