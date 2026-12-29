/**
 * Closer day routes: what goes on today's route, in what order, and why. Pure functions (unit-tested); the server
 * side (lib/routeServer.ts) loads the facts and saves the result once per closer per NZ day.
 *
 *   1. Carried over: the closer's previous route's stops they didn't visit, in their original walking order, while the
 *      site is still knockable, still theirs and nobody has recorded a door outcome there since.
 *   2. Re-knocks that are due (Settings):
 *        no answer             -> after reknock_no_answer_days, at most reknock_no_answer_max knocks in total
 *                                 (the first knock included), counting no-answers since the last other door outcome
 *        not now               -> after reknock_not_now_months
 *        renting · landlord pack -> after reknock_renting_days
 *      Never: not interested, no hawkers, do-not-knock (or any other outcome).
 *      Due dates are NZ calendar days: a no answer on Monday with 3 days is due on Thursday's route.
 *   3. New: never-knocked sites (new / flyer delivered), best deal score first, or in the campaign's sort when the
 *      closer's territories belong to a campaign built with one (lib/routeServer.ts campaignRank).
 *   ...up to the closer's route size. Carried stops keep their order and come first; re-knocks are picked before new
 *   sites, then re-knocks and new sites are walked together nearest-first from the last carried stop (or the closer's
 *   location, or the best-scored pick).
 *
 * Route size: the closer's own size (Team page), else Settings' closer_route_size. "Auto" = average doors completed
 * a day over the closer's last route_auto_days working days (days with at least one door outcome), plus
 * route_auto_uplift_pct, rounded and kept between route_auto_min and route_auto_max. No history yet = the default.
 */
import { nearestNeighbourRoute, type Stop } from "./route";
import { addDays } from "./calendar";
import { addMonths } from "./time";

export interface RouteSettings {
  closer_route_size: number;
  reknock_no_answer_days?: number | string | null; reknock_no_answer_max?: number | string | null;
  reknock_not_now_months?: number | string | null; reknock_renting_days?: number | string | null;
  route_auto_days?: number | string | null; route_auto_uplift_pct?: number | string | null;
  route_auto_min?: number | string | null; route_auto_max?: number | string | null;
}
/** Same defaults as the settings table (migration 20); used only if a value is missing from an old cached copy. */
export const ROUTE_DEFAULTS = {
  closer_route_size: 50, reknock_no_answer_days: 3, reknock_no_answer_max: 3, reknock_not_now_months: 6, reknock_renting_days: 30,
  route_auto_days: 7, route_auto_uplift_pct: 20, route_auto_min: 30, route_auto_max: 80,
} as const;
type K = keyof typeof ROUTE_DEFAULTS;
export const rs = (s: Partial<RouteSettings> | null | undefined, k: K): number => {
  const v = (s as Record<string, unknown> | null | undefined)?.[k];
  return v == null || v === "" || Number.isNaN(Number(v)) ? ROUTE_DEFAULTS[k] : Number(v);
};

export type StopReason = "carried" | "reknock" | "new";
export const REASON_LABEL: Record<StopReason, string> = { carried: "Carried over", reknock: "Re-knock", new: "New" };

/** A knockable site as route_facts() returns it. */
export interface RouteSite extends Stop {
  status: string; do_not_knock?: boolean | null;
  last_type?: string | null; last_at?: string | null; last_closer?: string | null; no_answer_streak?: number | null;
}
export interface PrevStop {
  site_id: string; position: number; reason: StopReason; reason_detail: string; reknock_try: number | null;
  carried_from: string | null; visited: boolean; knocked_since: boolean;
}
export interface PlannedStop {
  site_id: string; position: number; reason: StopReason; reason_detail: string; reknock_try: number | null; carried_from: string | null;
}

/** "Tue 29 Dec" for a day key (fixed format, so saved reasons read the same whatever the server's locale data). */
export function shortDay(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]} ${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}`;
}
const NZ_DAY = (t: string) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" });

export interface ReknockCheck { due: boolean; dueDay: string | null; detail: string; tryNo: number | null }
/** Is this site due for a re-knock on `day` (NZ "YYYY-MM-DD")? Explains itself either way. */
export function reknockDue(site: RouteSite, day: string, s: Partial<RouteSettings>): ReknockCheck {
  const no = { due: false, dueDay: null, tryNo: null };
  if (site.do_not_knock) return { ...no, detail: "Do not knock" };
  if (!site.last_at) return { ...no, detail: "No door outcome recorded" };
  const from = NZ_DAY(site.last_at);
  switch (site.status) {
    case "no_answer": {
      const max = rs(s, "reknock_no_answer_max"), n = Math.max(1, Number(site.no_answer_streak) || 1);
      if (n >= max) return { ...no, detail: `No answer ${n} times: no more re-knocks (max ${max} knocks)` };
      const dueDay = addDays(from, rs(s, "reknock_no_answer_days"));
      return { due: day >= dueDay, dueDay, tryNo: n + 1, detail: `Re-knock: no answer, try ${n + 1} of ${max}` };
    }
    case "not_now": {
      const m = rs(s, "reknock_not_now_months"), dueDay = addMonths(from, m);
      return { due: day >= dueDay, dueDay, tryNo: null, detail: `Re-knock: not now (${m} ${m === 1 ? "month" : "months"} on)` };
    }
    case "renting_landlord_pack": {
      const d = rs(s, "reknock_renting_days"), dueDay = addDays(from, d);
      return { due: day >= dueDay, dueDay, tryNo: null, detail: `Re-knock: renting · landlord pack (${d} days on)` };
    }
    default:
      return { ...no, detail: "Never re-knocked" };
  }
}

export interface BuildInput<T extends RouteSite> {
  day: string;
  size: number;
  prev: { route_date: string; stops: PrevStop[] } | null;
  sites: T[];                                   // knockable sites the closer can see (+ re-knocks queued for them)
  taken?: Iterable<string>;                     // on someone else's route today
  settings: Partial<RouteSettings>;
  scoreOf?: (s: T) => number;
  /** order for picking new sites (a campaign's sort); default: deal score, highest first */
  rankNew?: { compare: (a: T, b: T) => number; label: string } | null;
  start?: { lat: number; lon: number } | null;
}
export interface BuiltRoute { stops: PlannedStop[]; carried: number; reknocks: number; fresh: number; carriedFrom: string | null }

export function buildRoute<T extends RouteSite>(inp: BuildInput<T>): BuiltRoute {
  const size = Math.max(0, Math.floor(inp.size));
  const byId = new Map(inp.sites.map((s) => [s.site_id, s]));
  const taken = new Set(inp.taken ?? []);
  const used = new Set<string>();
  const out: PlannedStop[] = [];

  // 1. carried over, original walking order
  const prevLabel = inp.prev ? shortDay(inp.prev.route_date) : "";
  for (const p of [...(inp.prev?.stops ?? [])].sort((a, b) => a.position - b.position)) {
    if (out.length >= size) break;
    const s = byId.get(p.site_id);
    if (p.visited || p.knocked_since || !s || s.do_not_knock || taken.has(p.site_id) || used.has(p.site_id)) continue;
    const origin = p.reason === "carried" ? p.reason_detail.replace(/^Carried over from [^·]+(· )?/, "") : p.reason === "reknock" ? p.reason_detail : "";
    used.add(p.site_id);
    out.push({ site_id: p.site_id, position: out.length + 1, reason: "carried", reknock_try: p.reknock_try,
      carried_from: inp.prev!.route_date,
      reason_detail: [`Carried over from ${prevLabel}`, origin.trim()].filter(Boolean).join(" · ") });
  }
  const carried = out.length;

  // 2. re-knocks due (longest-waiting first), 3. new sites by deal score
  const score = inp.scoreOf ?? (() => 0);
  const due = inp.sites
    .filter((s) => !used.has(s.site_id) && !taken.has(s.site_id) && s.status !== "new" && s.status !== "flyer_delivered")
    .map((s) => ({ s, c: reknockDue(s, inp.day, inp.settings) }))
    .filter((x) => x.c.due)
    .sort((a, b) => (a.c.dueDay! < b.c.dueDay! ? -1 : a.c.dueDay! > b.c.dueDay! ? 1 : score(b.s) - score(a.s)));
  const room = Math.max(0, size - carried);
  const re = due.slice(0, room);
  const fresh = inp.sites
    .filter((s) => (s.status === "new" || s.status === "flyer_delivered") && !s.do_not_knock && !used.has(s.site_id) && !taken.has(s.site_id))
    .map((s) => ({ s, v: score(s) }))
    .sort((a, b) => (inp.rankNew ? inp.rankNew.compare(a.s, b.s) : 0) || b.v - a.v || (a.s.site_id < b.s.site_id ? -1 : 1))
    .slice(0, Math.max(0, room - re.length));

  const detail = new Map<string, { reason: StopReason; detail: string; tryNo: number | null }>();
  for (const x of re) detail.set(x.s.site_id, { reason: "reknock", detail: x.c.detail, tryNo: x.c.tryNo });
  for (const x of fresh) detail.set(x.s.site_id, { reason: "new", detail: inp.rankNew ? `New · ${inp.rankNew.label}` : inp.scoreOf ? `New · deal score ${x.v}` : "New", tryNo: null });
  const picked = [...re.map((x) => x.s), ...fresh.map((x) => x.s)];
  const last = out.length ? byId.get(out[out.length - 1].site_id) ?? null : null;
  const start = last ? { lat: last.lat, lon: last.lon } : inp.start ?? (fresh[0] ? { lat: fresh[0].s.lat, lon: fresh[0].s.lon } : null);
  for (const s of nearestNeighbourRoute(picked, start, picked.length)) {
    const d = detail.get(s.site_id)!;
    out.push({ site_id: s.site_id, position: out.length + 1, reason: d.reason, reason_detail: d.detail, reknock_try: d.tryNo, carried_from: null });
  }
  return { stops: out, carried, reknocks: re.length, fresh: fresh.length, carriedFrom: carried ? inp.prev!.route_date : null };
}

/** Average doors a day over the last `n` working days before `day` (days with at least one door outcome). */
export function avgDoors(days: { day: string; doors: number }[], n: number, day: string): { avg: number | null; days: number } {
  const worked = days.filter((d) => d.day < day && Number(d.doors) > 0).sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, Math.max(1, n));
  if (!worked.length) return { avg: null, days: 0 };
  return { avg: worked.reduce((t, d) => t + Number(d.doors), 0) / worked.length, days: worked.length };
}

export interface SizeProfile { route_size?: number | null; route_auto?: boolean | null }
/** The closer's route size for the day and why. */
export function routeSize(p: SizeProfile, avg: { avg: number | null; days: number }, s: Partial<RouteSettings>): { size: number; note: string; auto: boolean } {
  const def = rs(s, "closer_route_size");
  if (p.route_auto) {
    if (avg.avg == null) return { size: def, auto: true, note: `Auto: no doors recorded yet, so the default ${def}` };
    const up = rs(s, "route_auto_uplift_pct"), lo = rs(s, "route_auto_min"), hi = Math.max(lo, rs(s, "route_auto_max"));
    const raw = Math.round(avg.avg * (1 + up / 100));
    const size = Math.min(hi, Math.max(lo, raw));
    const base = `Auto: ${avg.avg.toFixed(1)} doors a day (last ${avg.days} working ${avg.days === 1 ? "day" : "days"}) + ${up}% = ${raw}`;
    return { size, auto: true, note: size === raw ? base : `${base}, kept within ${lo}–${hi}: ${size}` };
  }
  if (p.route_size != null && Number(p.route_size) > 0) return { size: Number(p.route_size), auto: false, note: "Set for this closer" };
  return { size: def, auto: false, note: "Default from Settings" };
}
