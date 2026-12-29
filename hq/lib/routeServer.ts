import "server-only";
/**
 * Today's route on the server: built once per closer per NZ day (lib/routePlan.ts rules), saved through the
 * create_route() RPC (service role only, so a closer can't edit their own route), and read back with each stop's
 * reason. Called by the closer app on first open (/api/route/today) and by the morning job (/api/cron/briefings).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { avgDoors, buildRoute, routeSize, rs, type PrevStop, type RouteSite, type StopReason } from "./routePlan";
import { dealScore } from "./score";
import { campaignRank } from "./routeRank";
import type { Settings } from "./types";

/** Site fields the closer app needs (same as components/closer/CloserApp.tsx). */
export const ROUTE_SITE_FIELDS = "site_id,address,suburb,lat,lon,tier,status,do_not_knock,fits_3bed,fits_2bed,crane_needed_3bed,crane_needed_2bed,rent_3bed_median,rent_2bed_median,rent_3bed_source,rent_2bed_source,site_m2,territory_id,ipa,watercare_services,bonds_3bed,bonds_2bed,tags";

export interface RouteStopView {
  site_id: string; position: number; reason: StopReason; reason_detail: string; reknock_try: number | null;
  carried_from: string | null; visited_at: string | null;
}
export interface RouteView {
  route: { id: string; closer_id: string; route_date: string; size: number; size_note: string; source: string; created_at: string };
  stops: RouteStopView[];
  sites: Record<string, unknown>[];
  counts: { stops: number; carried: number; reknocks: number; fresh: number; visited: number };
  carriedFrom: string | null;
}

interface Facts {
  closer: { id: string; name: string; active: boolean; role: string; route_size: number | null; route_auto: boolean };
  prev: { id: string; route_date: string; stops: PrevStop[] } | null;
  sites: (RouteSite & Record<string, unknown>)[];
  taken: string[];
  doors: { day: string; doors: number }[];
  campaigns?: { territory_id: string; campaign_id: string; name: string; sort: string }[];
}

/** Today's route for a closer: the saved one, or build and save it now. Safe to call any number of times. */
export async function ensureRoute(svc: SupabaseClient, closerId: string, day: string, settings: Settings,
  opts: { source?: "app" | "cron"; start?: { lat: number; lon: number } | null } = {}): Promise<RouteView | null> {
  const have = await loadRoute(svc, closerId, day);
  if (have) return have;
  const f = await svc.rpc("route_facts", { p_closer: closerId, p_day: day });
  if (f.error) throw new Error(`route_facts: ${f.error.message}`);
  const facts = f.data as Facts;
  if (!facts.closer.active) return null;
  const size = routeSize(facts.closer, avgDoors(facts.doors, rs(settings, "route_auto_days"), day), settings);
  const built = buildRoute({
    day, size: size.size, prev: facts.prev, sites: facts.sites, taken: facts.taken, settings,
    scoreOf: (s) => dealScore(s as never, settings).score, rankNew: campaignRank(facts, settings), start: opts.start ?? null,
  });
  const c = await svc.rpc("create_route", {
    p_closer: closerId, p_day: day, p_size: size.size, p_size_note: size.note, p_stops: built.stops, p_source: opts.source ?? "app",
  });
  if (c.error) throw new Error(`create_route: ${c.error.message}`);
  return loadRoute(svc, closerId, day);
}

/** The saved route for a closer and day, with its stops in walking order and their sites (null if none yet). */
export async function loadRoute(sb: SupabaseClient, closerId: string, day: string): Promise<RouteView | null> {
  const r = await sb.from("routes").select("*").eq("closer_id", closerId).eq("route_date", day).maybeSingle();
  if (r.error) throw new Error(`routes: ${r.error.message}`);
  if (!r.data) return null;
  const s = await sb.from("route_stops").select(`site_id,position,reason,reason_detail,reknock_try,carried_from,visited_at,sites(${ROUTE_SITE_FIELDS})`)
    .eq("route_id", r.data.id).order("position");
  if (s.error) throw new Error(`route_stops: ${s.error.message}`);
  const rows = (s.data ?? []) as unknown as (RouteStopView & { sites: Record<string, unknown> | null })[];
  const stops = rows.map(({ sites: _s, ...x }) => x as RouteStopView);
  const n = (k: StopReason) => stops.filter((x) => x.reason === k).length;
  return {
    route: r.data,
    stops,
    sites: rows.map((x) => x.sites).filter((x): x is Record<string, unknown> => !!x),
    counts: { stops: stops.length, carried: n("carried"), reknocks: n("reknock"), fresh: n("new"), visited: stops.filter((x) => x.visited_at).length },
    carriedFrom: stops.find((x) => x.reason === "carried")?.carried_from ?? null,
  };
}
