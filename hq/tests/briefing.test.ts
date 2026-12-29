import { describe, expect, it } from "vitest";
import { adminEmail, briefingDue, briefingMode, closerEmail, summaryPeriod } from "../lib/briefing";
import { closerPerf, dayCompletion, type DayRow } from "../lib/performance";
import { addMonths, hhmmMinutes, isoWeekday, nzParts } from "../lib/time";
import { secretOk } from "../lib/cronAuth";

describe("NZ time (Pacific/Auckland, DST-safe)", () => {
  it("summer (NZDT, UTC+13) and winter (NZST, UTC+12)", () => {
    expect(nzParts("2026-12-29T18:00:00Z")).toMatchObject({ day: "2026-12-30", weekday: 3, hhmm: "07:00", minutes: 420 });
    expect(nzParts("2026-07-01T19:00:00Z")).toMatchObject({ day: "2026-07-02", weekday: 4, hhmm: "07:00" });
  });
  it("across the DST changes", () => {
    // NZDT ends Sun 5 Apr 2026 03:00 -> 02:00; starts Sun 27 Sep 2026 02:00 -> 03:00
    expect(nzParts("2026-04-05T13:30:00Z").hhmm).toBe("01:30"); // after the change: UTC+12
    expect(nzParts("2026-04-04T13:30:00Z").hhmm).toBe("02:30"); // before the change: UTC+13
    expect(nzParts("2026-04-04T18:00:00Z")).toMatchObject({ day: "2026-04-05", hhmm: "06:00" }); // Sunday: 7am NZST is 19:00Z
    expect(nzParts("2026-04-05T19:00:00Z")).toMatchObject({ day: "2026-04-06", hhmm: "07:00" }); // Monday, UTC+12
    expect(nzParts("2026-09-26T13:30:00Z").hhmm).toBe("01:30"); // Sunday 27 Sep before the change: UTC+12
    expect(nzParts("2026-09-26T19:00:00Z")).toMatchObject({ day: "2026-09-27", hhmm: "08:00" }); // after it: UTC+13
    expect(nzParts("2026-09-27T18:00:00Z")).toMatchObject({ day: "2026-09-28", hhmm: "07:00" }); // Monday, UTC+13
  });
  it("calendar helpers", () => {
    expect(isoWeekday("2026-12-28")).toBe(1);
    expect(isoWeekday("2027-01-03")).toBe(7);
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2026-12-29", 6)).toBe("2027-06-29");
    expect(hhmmMinutes("07:00")).toBe(420);
    expect(hhmmMinutes("7am")).toBeNull();
  });
});

describe("when briefings go out", () => {
  const S = { briefing_enabled: true, briefing_time: "07:00", briefing_days: [1, 2, 3, 4, 5] };
  it("on a briefing day at or after the time, NZ local", () => {
    expect(briefingDue(S, new Date("2026-12-29T17:59:00Z"))).toMatchObject({ due: false, day: "2026-12-30", reason: expect.stringMatching(/Before 07:00/) });
    expect(briefingDue(S, new Date("2026-12-29T18:00:00Z"))).toMatchObject({ due: true, day: "2026-12-30", workingDay: true });
    expect(briefingDue(S, new Date("2026-12-30T03:00:00Z")).due).toBe(true); // 4pm, same day, not yet sent: still goes
  });
  it("7am in winter is 19:00 UTC the day before", () => {
    expect(briefingDue(S, new Date("2026-07-01T18:45:00Z")).due).toBe(false);
    expect(briefingDue(S, new Date("2026-07-01T19:00:00Z")).due).toBe(true);
  });
  it("not on other days or when switched off; the time is editable", () => {
    expect(briefingDue(S, new Date("2027-01-02T20:00:00Z"))).toMatchObject({ due: false, workingDay: false, reason: "Sun isn't a briefing day" });
    expect(briefingDue({ ...S, briefing_enabled: false }, new Date("2026-12-29T20:00:00Z"))).toMatchObject({ due: false, reason: expect.stringMatching(/off/) });
    expect(briefingDue({ ...S, briefing_time: "08:30" }, new Date("2026-12-29T19:00:00Z")).due).toBe(false);
    expect(briefingDue({ ...S, briefing_days: [6] }, new Date("2027-01-01T20:00:00Z")).due).toBe(true); // Sat 2 Jan
  });
  it("preview unless BRIEFINGS_LIVE=1 and Resend is set up", () => {
    expect(briefingMode({})).toMatchObject({ live: false, missing: ["RESEND_API_KEY", "EMAIL_FROM", "BRIEFINGS_LIVE=1"] });
    expect(briefingMode({ RESEND_API_KEY: "k", EMAIL_FROM: "a@b.nz" })).toMatchObject({ live: false, missing: ["BRIEFINGS_LIVE=1"] });
    expect(briefingMode({ BRIEFINGS_LIVE: "1", EMAIL_FROM: "a@b.nz" })).toMatchObject({ live: false, missing: ["RESEND_API_KEY"] });
    expect(briefingMode({ BRIEFINGS_LIVE: "1", RESEND_API_KEY: "k", EMAIL_FROM: "a@b.nz" })).toMatchObject({ live: true, missing: [] });
    expect(JSON.stringify(briefingMode({ BRIEFINGS_LIVE: "1", RESEND_API_KEY: "secret-value", EMAIL_FROM: "a@b.nz" }))).not.toContain("secret-value");
  });
  it("the admin summary covers yesterday, or Friday to Sunday on a Monday", () => {
    const S2 = { briefing_days: [1, 2, 3, 4, 5] };
    expect(summaryPeriod("2026-12-30", S2)).toMatchObject({ from: "2026-12-29", to: "2026-12-29" });
    expect(summaryPeriod("2026-12-28", S2)).toMatchObject({ from: "2026-12-25", to: "2026-12-27" });
    expect(summaryPeriod("2026-12-28", { briefing_days: [1, 2, 3, 4, 5, 6, 7] })).toMatchObject({ from: "2026-12-27", to: "2026-12-27" });
  });
  it("cron secret compare", () => {
    expect(secretOk("abc", "abc")).toBe(true);
    expect(secretOk("abd", "abc")).toBe(false);
    expect(secretOk("abc", undefined)).toBe(false);
    expect(secretOk(null, "abc")).toBe(false);
  });
});

describe("briefing content", () => {
  it("closer: stops, first address, follow-ups, visits and the app link; escapes text", () => {
    const e = closerEmail({
      name: "Aroha Smith", day: "2026-12-30", link: "https://hq.example/closer",
      route: { stops: 50, carried: 18, reknocks: 4, fresh: 28, visited: 0, first: "12 Gardner Avenue, New Lynn, Auckland 0600" },
      followUps: [{ title: "Call back <after 5>", due_at: "2026-12-29T20:00:00Z", address: "3 Oak St, Auckland 0610", overdue: true }],
      visits: [{ at: "2026-12-30T01:30:00Z", address: "9 Rata Rd, Auckland 0612" }],
    });
    expect(e.subject).toBe("Today: 50 stops, 1 follow-up, 1 visit");
    expect(e.text).toContain("Kia ora Aroha");
    expect(e.text).toContain("50 stops on today's route: 18 carried over, 4 re-knocks, 28 new.");
    expect(e.text).toContain("First stop: 12 Gardner Avenue, New Lynn");
    expect(e.text).toContain("Follow-ups due: 1 (1 overdue)");
    expect(e.text).toContain("2:30 pm 9 Rata Rd");
    expect(e.text).toContain("https://hq.example/closer");
    expect(e.html).toContain('href="https://hq.example/closer"');
    expect(e.html).toContain("Call back &lt;after 5&gt;");
    expect(e.html).not.toContain("<after 5>");
  });
  it("closer with no route and nothing due", () => {
    const e = closerEmail({ name: "", day: "2026-12-30", link: "x", route: null, followUps: [], visits: [] });
    expect(e.subject).toBe("Today: 0 stops");
    expect(e.text).toContain("No stops on today's route.");
  });
  it("admin: per-closer table with totals and overdue leads", () => {
    const e = adminEmail({ day: "2026-12-30", link: "https://hq.example/dashboard", overdueHours: 24,
      period: { from: "2026-12-29", to: "2026-12-29", label: "Tuesday 29 Dec" },
      rows: [{ name: "Aroha", knocks: 40, leads: 2, visits: 1, signed: 1 }, { name: "Ben", knocks: 30, leads: 1, visits: 0, signed: 0 }],
      overdue: [{ address: "5 Kauri St, Auckland 0610", source: "QR code", closer: "Ben", hours: 30 }] });
    expect(e.subject).toBe("Tuesday 29 Dec: 70 knocks, 3 leads, 1 visit, 1 signed · 1 overdue");
    expect(e.text).toContain("- Aroha: 40 / 2 / 1 / 1");
    expect(e.text).toContain("Total: 70 / 3 / 1 / 1");
    expect(e.text).toContain("5 Kauri St (QR code, Ben, 30 h)");
    expect(e.html).toContain("Yesterday at a glance");
  });
});

describe("route completion and the under-50% flag", () => {
  const row = (day: string, stops: number, visited: number, doors = visited): DayRow => ({ closer_id: "a", day, stops, visited, doors });
  it("a day's completion", () => {
    expect(dayCompletion(row("2026-12-29", 50, 40))).toEqual({ pct: 80, note: "40 of 50" });
    expect(dayCompletion(row("2026-12-29", 50, 0, 0))).toEqual({ pct: null, note: "no doors" });
    expect(dayCompletion(undefined)).toEqual({ pct: null, note: "no route" });
    expect(dayCompletion(row("2026-12-29", 50, 0, 12)).pct).toBe(0); // knocked elsewhere, not on the route
  });
  it("yesterday, last 7 days, and 3 route days running under 50%", () => {
    const rows = [
      row("2026-12-21", 50, 45), row("2026-12-22", 50, 20), row("2026-12-23", 50, 10),
      row("2026-12-24", 50, 0, 0),                                  // route, no doors: left out, doesn't break the run
      row("2026-12-29", 50, 24),
    ];
    const p = closerPerf(rows, "2026-12-30", { perf_flag_pct: 50, perf_flag_days: 3 });
    expect(p.yesterday).toEqual({ pct: 48, note: "24 of 50" });
    expect(p.week).toEqual({ pct: 34, visited: 34, stops: 100, days: 2 }); // 23rd and 29th (the 24th had no doors)
    expect(p).toMatchObject({ run: 3, flagged: true, flagNote: "Under 50% for 3 route days running" });
  });
  it("a good day ends the run; thresholds come from Settings", () => {
    const rows = [row("2026-12-22", 50, 20), row("2026-12-23", 50, 30), row("2026-12-29", 50, 20)];
    expect(closerPerf(rows, "2026-12-30", { perf_flag_pct: 50, perf_flag_days: 3 })).toMatchObject({ run: 1, flagged: false, flagNote: "1 of 3 days under 50%" });
    expect(closerPerf(rows, "2026-12-30", { perf_flag_pct: 70, perf_flag_days: 3 })).toMatchObject({ run: 3, flagged: true });
    expect(closerPerf(rows, "2026-12-30", { perf_flag_pct: 50, perf_flag_days: 1 }).flagged).toBe(true);
  });
});
