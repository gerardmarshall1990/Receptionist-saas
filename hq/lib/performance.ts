/**
 * Closer performance from closer_days() rows (one per closer per NZ day: stops on the route, stops visited, doors).
 *
 *   Route completion (a day)   = stops visited ÷ stops on that day's route.
 *   Last 7 days                = all stops visited ÷ all stops, over the route days in the 7 days before today.
 *   A route day only counts once the closer worked it (recorded at least one door outcome that day). A day with a
 *   route but no doors at all is shown as "no doors" and left out, so days off and leave don't drag the numbers down
 *   or start a run of bad days.
 *   Flag: the last perf_flag_days counted route days in a row (in the 8 weeks loaded) were each under perf_flag_pct.
 *   Average doors a day        = doors over the last route_auto_days working days (lib/routePlan.ts avgDoors).
 */
import { addDays } from "./calendar";

export interface DayRow { closer_id: string; day: string; stops: number; visited: number; doors: number }
export interface PerfSettings { perf_flag_pct?: number | string | null; perf_flag_days?: number | string | null }
export const PERF_DEFAULTS = { perf_flag_pct: 50, perf_flag_days: 3 } as const;
const ps = (s: PerfSettings | null | undefined, k: keyof typeof PERF_DEFAULTS) => {
  const v = s?.[k];
  return v == null || v === "" || Number.isNaN(Number(v)) ? PERF_DEFAULTS[k] : Number(v);
};

/** Completion % for one day (0-100, rounded), or why there's none. */
export function dayCompletion(r: DayRow | undefined): { pct: number | null; note: string } {
  if (!r || !r.stops) return { pct: null, note: "no route" };
  if (!r.doors) return { pct: null, note: "no doors" };
  return { pct: Math.round((100 * r.visited) / r.stops), note: `${r.visited} of ${r.stops}` };
}

export interface CloserPerf {
  yesterday: { pct: number | null; note: string };
  week: { pct: number | null; visited: number; stops: number; days: number };
  run: number;                // counted route days in a row under the threshold, most recent first
  flagged: boolean;
  flagNote: string;
}

/** Yesterday, last 7 days and the under-threshold flag for one closer's rows, as of NZ day `today`. */
export function closerPerf(rows: DayRow[], today: string, s?: PerfSettings | null): CloserPerf {
  const pct = ps(s, "perf_flag_pct"), need = ps(s, "perf_flag_days");
  const by = new Map(rows.map((r) => [r.day, r]));
  const yesterday = dayCompletion(by.get(addDays(today, -1)));
  const from = addDays(today, -7);
  const wk = rows.filter((r) => r.day >= from && r.day < today && r.stops > 0 && r.doors > 0);
  const visited = wk.reduce((t, r) => t + r.visited, 0), stops = wk.reduce((t, r) => t + r.stops, 0);
  const counted = rows.filter((r) => r.day < today && r.stops > 0 && r.doors > 0)
    .sort((a, b) => (a.day < b.day ? 1 : -1));
  let run = 0;
  for (const r of counted) { if ((100 * r.visited) / r.stops < pct) run++; else break; }
  const flagged = run >= need;
  return {
    yesterday,
    week: { pct: stops ? Math.round((100 * visited) / stops) : null, visited, stops, days: wk.length },
    run, flagged,
    flagNote: flagged ? `Under ${pct}% for ${run} route days running` : run ? `${run} of ${need} days under ${pct}%` : "",
  };
}

/** Group closer_days() rows by closer. */
export function byCloser(rows: DayRow[]): Map<string, DayRow[]> {
  const m = new Map<string, DayRow[]>();
  for (const r of rows) {
    const x = { ...r, stops: Number(r.stops), visited: Number(r.visited), doors: Number(r.doors), day: String(r.day).slice(0, 10) };
    (m.get(x.closer_id) ?? m.set(x.closer_id, []).get(x.closer_id)!).push(x);
  }
  return m;
}
