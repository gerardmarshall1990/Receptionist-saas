import { getSettings, requireAdmin } from "@/lib/session";
import TeamApp, { type RouteStat } from "@/components/admin/TeamApp";
import { avgDoors, routeSize, rs } from "@/lib/routePlan";
import { byCloser, type DayRow } from "@/lib/performance";
import { addDays, nzToday } from "@/lib/calendar";
import type { Profile } from "@/lib/types";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const { supabase, profile } = await requireAdmin();
  const today = nzToday();
  const [{ data: people }, { data: dash }, settings, days] = await Promise.all([
    supabase.from("profiles").select("*").order("active", { ascending: false }).order("name"),
    supabase.rpc("dashboard", { p_campaign: null, p_since: null }),
    getSettings(supabase),
    supabase.rpc("closer_days", { p_from: addDays(today, -56), p_to: today }),
  ]);
  const stats = Object.fromEntries(((dash?.leaderboard ?? []) as ({ id: string } & Record<string, never>)[]).map((r) => [r.id, r]));
  // average doors a day (last route_auto_days working days) and what Auto would give for tomorrow's route
  const rows = byCloser((days.data ?? []) as DayRow[]);
  const n = rs(settings, "route_auto_days");
  const routeStats: Record<string, RouteStat> = {};
  for (const p of (people ?? []) as Profile[]) {
    const a = avgDoors((rows.get(p.id) ?? []).map((r) => ({ day: r.day, doors: r.doors })), n, addDays(today, 1));
    const auto = routeSize({ route_auto: true }, a, settings);
    routeStats[p.id] = { avg: a.avg, days: a.days, autoSize: auto.size, autoNote: auto.note };
  }
  return <TeamApp people={(people ?? []) as Profile[]} stats={stats as never} meId={profile.id} routeStats={routeStats}
    defaultSize={rs(settings, "closer_route_size")} autoDays={n} briefingTime={settings.briefing_time ?? "07:00"} />;
}
