/**
 * Calendar helpers in New Zealand time (Pacific/Auckland), whatever the device's own time zone.
 * Days are "YYYY-MM-DD" keys; weeks start on Monday.
 */
import { nzMidnight } from "./time";

const TZ = "Pacific/Auckland";

/** The NZ calendar day of an instant. */
export function nzDay(t: string | number | Date): string {
  return new Date(t).toLocaleDateString("en-CA", { timeZone: TZ });
}
/** Add whole days to a day key (calendar arithmetic, DST-safe). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Monday of the week containing `day`. */
export function weekStart(day: string): string {
  const dow = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(day, -dow);
}
/** The 7 day keys (Mon..Sun) of the week containing `day`. */
export function weekDays(day: string): string[] {
  const m = weekStart(day);
  return Array.from({ length: 7 }, (_, i) => addDays(m, i));
}
/** [start, end) instants covering whole NZ days from `first` to `last` inclusive. */
export function dayRange(first: string, last = first): { from: Date; to: Date } {
  return { from: nzMidnight(first), to: nzMidnight(addDays(last, 1)) };
}
/** Group items into the given NZ days (items outside them are dropped), each day sorted by time. */
export function bucketByDay<T>(items: T[], at: (x: T) => string, days: string[]): Record<string, T[]> {
  const out: Record<string, T[]> = Object.fromEntries(days.map((d) => [d, [] as T[]]));
  for (const x of items) { const k = nzDay(at(x)); if (out[k]) out[k].push(x); }
  for (const k of days) out[k].sort((a, b) => Date.parse(at(a)) - Date.parse(at(b)));
  return out;
}
/** "9:30 am" in NZ time. */
export const nzTime = (t: string | number | Date) => new Date(t).toLocaleTimeString("en-NZ", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
/** "Mon 29 Dec" for a day key. */
export const dayLabel = (day: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-NZ", { ...opts, timeZone: "UTC" });
/** Today's NZ day key. */
export const nzToday = () => nzDay(Date.now());
/** A datetime-local input value ("YYYY-MM-DDTHH:mm", device time) for an instant. */
export function localInput(t: string | number | Date): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
