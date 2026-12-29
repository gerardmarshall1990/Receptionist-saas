/**
 * New Zealand public holidays (national + Auckland Anniversary Day) and working-day arithmetic, for the cooling-off
 * countdown on signed deals. Pure functions on "YYYY-MM-DD" day keys (unit-tested in tests/holidays.test.ts).
 *
 * Rules (Holidays Act 2003, as amended; Te Kāhui o Matariki Public Holiday Act 2022):
 * - New Year's Day (1 Jan) and the day after (2 Jan), Christmas Day (25 Dec) and Boxing Day (26 Dec): when one falls
 *   on a weekend it is observed on the next weekday that isn't already a holiday ("Mondayisation"), e.g. Christmas on a
 *   Saturday → Monday 27, Boxing Day on the Sunday → Tuesday 28.
 * - Waitangi Day (6 Feb) and Anzac Day (25 Apr): on a Saturday or Sunday, observed the following Monday.
 * - Good Friday and Easter Monday (Western Easter).
 * - King's Birthday: first Monday in June. Labour Day: fourth Monday in October.
 * - Matariki: the Friday set in Schedule 1 of the Matariki Act (2022–2052).
 * - Auckland Anniversary Day: the Monday nearest 29 January (29 Jan on Fri–Sun → the following Monday,
 *   Tue–Thu → the Monday before). The business is in Auckland.
 * The database keeps the same list in public.public_holidays (migration 22, seeded 2026–2032 from this generator;
 * tests/db/messages.test.ts checks they match).
 */
import { addDays } from "./calendar";
import { isoWeekday } from "./time";

export interface Holiday { day: string; name: string }

/** Schedule 1, Te Kāhui o Matariki Public Holiday Act 2022. */
export const MATARIKI: Record<number, string> = {
  2022: "2022-06-24", 2023: "2023-07-14", 2024: "2024-06-28", 2025: "2025-06-20", 2026: "2026-07-10", 2027: "2027-06-25",
  2028: "2028-07-14", 2029: "2029-07-06", 2030: "2030-06-21", 2031: "2031-07-11", 2032: "2032-07-02", 2033: "2033-06-24",
  2034: "2034-07-07", 2035: "2035-06-29", 2036: "2036-07-18", 2037: "2037-07-10", 2038: "2038-06-25", 2039: "2039-07-15",
  2040: "2040-07-06", 2041: "2041-07-19", 2042: "2042-07-11", 2043: "2043-07-03", 2044: "2044-06-24", 2045: "2045-07-07",
  2046: "2046-06-29", 2047: "2047-07-19", 2048: "2048-07-03", 2049: "2049-06-25", 2050: "2050-07-15", 2051: "2051-06-30",
  2052: "2052-06-21",
};

const key = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const isWeekend = (day: string) => isoWeekday(day) >= 6;

/** Easter Sunday (Anonymous Gregorian algorithm). */
export function easterSunday(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return key(y, month, day);
}
/** The n-th Monday (1-based) of a month. */
function nthMonday(y: number, m: number, n: number): string {
  let d = key(y, m, 1);
  while (isoWeekday(d) !== 1) d = addDays(d, 1);
  return addDays(d, 7 * (n - 1));
}
/** Monday nearest a date (Fri–Sun → following Monday, Tue–Thu → preceding Monday). */
function mondayNearest(day: string): string {
  const w = isoWeekday(day);
  return w === 1 ? day : w <= 4 ? addDays(day, 1 - w) : addDays(day, 8 - w);
}
/** A pair of consecutive holidays (1–2 Jan, 25–26 Dec), each moved off the weekend to the next free weekday. */
function pair(first: string, second: string, names: [string, string]): Holiday[] {
  const out: Holiday[] = [];
  const taken = new Set<string>();
  // a day that falls on a weekday is kept; then the weekend ones take the next free weekdays in order
  for (const [d, n] of [[first, names[0]], [second, names[1]]] as const) if (!isWeekend(d)) { out.push({ day: d, name: n }); taken.add(d); }
  for (const [d, n] of [[first, names[0]], [second, names[1]]] as const) {
    if (!isWeekend(d)) continue;
    let x = addDays(d, 1);
    while (isWeekend(x) || taken.has(x)) x = addDays(x, 1);
    out.push({ day: x, name: `${n} (observed)` }); taken.add(x);
  }
  return out;
}
const mondayise = (day: string, name: string): Holiday =>
  isWeekend(day) ? { day: addDays(day, 8 - isoWeekday(day)), name: `${name} (observed)` } : { day, name };

/** Every public holiday observed in Auckland in a year, sorted. Throws for a year without a Matariki date. */
export function nzHolidays(y: number): Holiday[] {
  if (!MATARIKI[y]) throw new Error(`No Matariki date for ${y} (the Act's schedule covers 2022–2052)`);
  const easter = easterSunday(y);
  const list: Holiday[] = [
    ...pair(key(y, 1, 1), key(y, 1, 2), ["New Year's Day", "Day after New Year's Day"]),
    { day: mondayNearest(key(y, 1, 29)), name: "Auckland Anniversary Day" },
    mondayise(key(y, 2, 6), "Waitangi Day"),
    { day: addDays(easter, -2), name: "Good Friday" },
    { day: addDays(easter, 1), name: "Easter Monday" },
    mondayise(key(y, 4, 25), "Anzac Day"),
    { day: nthMonday(y, 6, 1), name: "King's Birthday" },
    { day: MATARIKI[y], name: "Matariki" },
    { day: nthMonday(y, 10, 4), name: "Labour Day" },
    ...pair(key(y, 12, 25), key(y, 12, 26), ["Christmas Day", "Boxing Day"]),
  ];
  return list.sort((a, b) => a.day.localeCompare(b.day));
}

const cache = new Map<number, Set<string>>();
function holidaySet(y: number): Set<string> {
  if (!cache.has(y)) cache.set(y, new Set(nzHolidays(y).map((h) => h.day)));
  return cache.get(y)!;
}
export const isHoliday = (day: string) => holidaySet(Number(day.slice(0, 4))).has(day);
/** Monday–Friday and not a public holiday. */
export const isWorkingDay = (day: string) => !isWeekend(day) && !isHoliday(day);

/** The n-th working day after `day` (the start day itself is not counted). */
export function addWorkingDays(day: string, n: number): string {
  let x = day;
  for (let left = Math.max(0, Math.floor(n)); left > 0;) { x = addDays(x, 1); if (isWorkingDay(x)) left--; }
  return x;
}

/**
 * Cooling-off for a deal signed on `signedDay` (NZ calendar day): it runs to the end of the `days`-th working day
 * after signing. While `today` is on or before that day the deal can't move on from Signed (except to Cancelled).
 */
export function coolingOff(signedDay: string, days: number, today: string): { until: string; active: boolean; left: number } {
  const until = addWorkingDays(signedDay, days);
  let left = 0;
  for (let x = addDays(today, 1); x <= until; x = addDays(x, 1)) if (isWorkingDay(x)) left++;   // working days after today
  return { until, active: today <= until, left };
}
