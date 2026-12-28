"use client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, dayRange, nzToday } from "@/lib/calendar";
import { pending } from "@/lib/offline";

/** End of today in NZ: follow-ups due before this are "today" (or overdue). */
export const endOfTodayNz = () => dayRange(nzToday(), nzToday()).to;
export const endOfWeekNz = () => dayRange(nzToday(), addDays(nzToday(), 6)).to;

/** Badge for the closer app's Today tab: open follow-ups due by tonight + unread notifications. */
export async function todayBadge(sb: SupabaseClient, meId: string): Promise<number | null> {
  const [f, n] = await Promise.all([
    sb.from("follow_ups").select("id", { count: "exact", head: true }).eq("assigned_to", meId).is("done_at", null).lt("due_at", endOfTodayNz().toISOString()),
    sb.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", meId).is("read_at", null),
  ]);
  if (f.error || n.error) return null;
  // ticks still waiting to sync shouldn't keep the badge up
  const ticked = pending().filter((o) => o.kind === "follow_up_update" && (o.row as { done_at?: string | null }).done_at).length;
  return Math.max(0, (f.count ?? 0) - ticked) + (n.count ?? 0);
}
