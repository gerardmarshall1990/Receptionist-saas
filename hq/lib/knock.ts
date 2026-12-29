/**
 * Knock checks: how far the closer's phone was from the house when an outcome was recorded, and the flag that follows
 * from the Settings thresholds. The database stores the distance (activities.distance_m, set on insert by
 * migration 21's knock_distance()) and the GPS accuracy; the flag is derived when shown, here and in SQL knock_flag(),
 * with the same rule, so a threshold change in Settings re-evaluates every knock and every flag can be explained.
 *   red   : distance over knock_red_m
 *   amber : distance over knock_amber_m, or GPS accuracy worse (larger) than knock_max_accuracy_m
 *   ok    : otherwise;  no_gps: no position recorded
 */
import { ACTIVITY_LABEL } from "./types";

export interface KnockSettings { knock_amber_m: number; knock_red_m: number; knock_max_accuracy_m: number }
export const KNOCK_DEFAULTS: KnockSettings = { knock_amber_m: 75, knock_red_m: 300, knock_max_accuracy_m: 100 };
/** The three thresholds from a Settings row (defaults where missing or not a number). */
export function knockSettings(s?: object | null): KnockSettings {
  const r = (s ?? {}) as Partial<Record<keyof KnockSettings, unknown>>;
  const n = (k: keyof KnockSettings) => {
    const v = Number(r[k]);
    return r[k] != null && r[k] !== "" && Number.isFinite(v) ? v : KNOCK_DEFAULTS[k];
  };
  return { knock_amber_m: n("knock_amber_m"), knock_red_m: n("knock_red_m"), knock_max_accuracy_m: n("knock_max_accuracy_m") };
}

export type KnockFlag = "ok" | "amber" | "red" | "no_gps";
export type DistanceRef = "house" | "site";

export function knockFlag(m: number | null | undefined, acc: number | null | undefined, s: KnockSettings): KnockFlag {
  if (m == null || Number.isNaN(m)) return "no_gps";
  if (m > s.knock_red_m) return "red";
  if (m > s.knock_amber_m || (acc ?? 0) > s.knock_max_accuracy_m) return "amber";
  return "ok";
}

export const FLAG_LABEL: Record<KnockFlag, string> = { ok: "OK", amber: "Check", red: "Far away", no_gps: "No GPS" };
export const FLAG_MARK: Record<KnockFlag, string> = { ok: "✓", amber: "⚠", red: "✕", no_gps: "" };
/** text colour, soft background */
export const FLAG_COLOUR: Record<KnockFlag, { fg: string; bg: string }> = {
  ok: { fg: "#1F4D3A", bg: "#EEF2EC" }, amber: { fg: "#8A5A00", bg: "#FBEFD3" }, red: { fg: "#B8432A", bg: "#FDE6DF" }, no_gps: { fg: "#4A5A52", bg: "#EFEAE0" },
};

/** "12 m", "1.2 km" */
export function fmtMetres(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`;
}
export const refWord = (ref: DistanceRef | string | null | undefined) => (ref === "house" ? "house" : "site point");

/** Why the flag is what it is, with the numbers: shown as a tooltip / line wherever a flag is shown. */
export function flagReason(m: number | null | undefined, acc: number | null | undefined, ref: DistanceRef | string | null | undefined, s: KnockSettings): string {
  const f = knockFlag(m, acc, s);
  if (f === "no_gps") return "No GPS position was recorded with this activity.";
  const d = `${fmtMetres(m!)} from the ${refWord(ref)}`;
  const gps = acc != null ? `GPS accuracy ±${Math.round(acc)} m` : "GPS accuracy not reported";
  if (f === "red") return `${d}: over the ${s.knock_red_m} m red line. ${gps}.`;
  if (f === "amber") {
    const far = m! > s.knock_amber_m, vague = (acc ?? 0) > s.knock_max_accuracy_m;
    return `${far ? `${d} is over the ${s.knock_amber_m} m amber line` : d}; ${vague ? `GPS accuracy ±${Math.round(acc!)} m is worse than ${s.knock_max_accuracy_m} m` : gps}.`;
  }
  return `${d}: within ${s.knock_amber_m} m, ${gps}.`;
}

// ---- geometry (same maths as SQL knock_distance) -------------------------------------------------------------------

/** WGS84 metres per degree of longitude (kx) and latitude (ky) at a latitude. */
export function metresPerDegree(lat: number): { kx: number; ky: number } {
  const r = (d: number) => (d * Math.PI) / 180;
  return {
    ky: 111132.954 - 559.822 * Math.cos(r(2 * lat)) + 1.175 * Math.cos(r(4 * lat)),
    kx: 111412.84 * Math.cos(r(lat)) - 93.5 * Math.cos(r(3 * lat)),
  };
}
/** a point east/north metres from (lat, lng) */
export function offsetLatLng(lat: number, lng: number, east: number, north: number): { lat: number; lng: number } {
  const { kx, ky } = metresPerDegree(lat);
  return { lat: lat + north / ky, lng: lng + east / kx };
}

/** Distance (m) from a point to a ring of [lng, lat] (0 inside it); to the site point when there's no ring. */
export function distanceToRef(site: { lat: number; lon: number }, ring: [number, number][] | null | undefined, lat: number, lng: number): number {
  const { kx, ky } = metresPerDegree(site.lat);
  const px = (lng - site.lon) * kx, py = (lat - site.lat) * ky;
  if (!ring || ring.length < 3) return Math.hypot(px, py);
  const pts = ring.map(([x, y]) => [(x - site.lon) * kx, (y - site.lat) * ky]);
  let inside = false, best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
    if ((ay > py) !== (by > py) && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L));
    best = Math.min(best, Math.hypot(px - ax - t * dx, py - ay - t * dy));
  }
  return inside ? 0 : best;
}

// ---- NZ time and the status line -----------------------------------------------------------------------------------

/** "14 Jan 4:12pm" in NZ time; the year is added when it isn't this NZ year ("14 Jan 2025 4:12pm"). */
export function nzShort(t: number | string | Date, now: number | Date = Date.now()): string {
  const d = typeof t === "number" ? new Date(t < 1e11 ? t * 1000 : t) : new Date(t);
  const parts = (x: Date) => Object.fromEntries(new Intl.DateTimeFormat("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(x).map((p) => [p.type, p.value]));
  const p = parts(d), n = parts(new Date(now));
  const ampm = String(p.dayPeriod ?? "").toLowerCase().replace(/[^apm]/g, "");
  return `${p.day} ${p.month}${p.year !== n.year ? ` ${p.year}` : ""} ${p.hour}:${p.minute}${ampm}`;
}

/** A site's latest visit by a closer (map_points index 27). */
export interface Visit { type: string; at: number; closer: string | null; m: number | null; ref: DistanceRef | null; acc: number | null }
export function parseVisit(v: unknown): Visit | null {
  if (!Array.isArray(v) || v[0] == null) return null;
  return {
    type: String(v[0]), at: Number(v[1]), closer: (v[2] as string) ?? null, m: v[3] == null ? null : Number(v[3]),
    ref: (v[4] as DistanceRef) ?? null, acc: v[5] == null ? null : Number(v[5]),
  };
}

/** The outcome word in a status line ("Not now", "Spoke" for a plain knock). */
export const OUTCOME_SHORT: Record<string, string> = { ...ACTIVITY_LABEL, knocked: "Spoke" };

/** "12 m from house ✓", "180 m from site point ⚠", "12 m from house · GPS ±150 m ⚠", "No GPS" */
export function distanceText(m: number | null, acc: number | null, ref: string | null, s: KnockSettings): { text: string; flag: KnockFlag } {
  const flag = knockFlag(m, acc, s);
  if (flag === "no_gps") return { text: "No GPS", flag };
  const gps = (acc ?? 0) > s.knock_max_accuracy_m ? ` · GPS ±${Math.round(acc!)} m` : "";
  return { text: `${fmtMetres(m!)} from ${refWord(ref)}${gps} ${FLAG_MARK[flag]}`, flag };
}

/**
 * The hover card's status line: "Knocked · Aroha · 14 Jan 4:12pm · Not now · 12 m from house ✓",
 * "Flyer delivered · Aroha · 14 Jan 4:12pm · 8 m from house ✓", or "Not visited yet".
 */
export function statusLine(v: Visit | null, name: (id: string | null) => string, s: KnockSettings, now: number | Date = Date.now()):
  { lead: string; dist: string | null; flag: KnockFlag | null; text: string } {
  if (!v) return { lead: "Not visited yet", dist: null, flag: null, text: "Not visited yet" };
  const flyer = v.type === "flyer_delivered";
  const lead = [flyer ? "Flyer delivered" : "Knocked", name(v.closer), nzShort(v.at, now), flyer ? null : OUTCOME_SHORT[v.type] ?? v.type]
    .filter(Boolean).join(" · ");
  const d = distanceText(v.m, v.acc, v.ref, s);
  return { lead, dist: d.text, flag: d.flag, text: `${lead} · ${d.text}` };
}
