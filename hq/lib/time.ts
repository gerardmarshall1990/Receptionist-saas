/** Midnight in Auckland (NZST or NZDT) for a YYYY-MM-DD date, as a UTC Date. */
export function nzMidnight(day: string): Date {
  const guess = new Date(`${day}T00:00:00Z`);
  const local = new Date(guess.toLocaleString("en-US", { timeZone: "Pacific/Auckland" }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (local.getTime() - utc.getTime()));
}

/** NZ local wall-clock parts of an instant (DST-safe through Intl): day "YYYY-MM-DD", ISO weekday (1 = Monday), minutes since midnight. */
export function nzParts(t: string | number | Date = Date.now()): { day: string; weekday: number; minutes: number; hhmm: string } {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1;
  const h = Number(p.hour) % 24, m = Number(p.minute);
  return { day: `${p.year}-${p.month}-${p.day}`, weekday, minutes: h * 60 + m, hhmm: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` };
}
/** ISO weekday (1 = Monday ... 7 = Sunday) of a "YYYY-MM-DD" day key. */
export const isoWeekday = (day: string) => ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
/** Add calendar months to a day key; the day is clamped to the month's length (31 Aug + 6 months = 28/29 Feb). */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}
/** "HH:MM" to minutes since midnight (null when malformed). */
export function hhmmMinutes(s: string | null | undefined): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(s ?? "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
