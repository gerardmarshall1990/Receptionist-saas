import "server-only";
import { redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";
import type { Profile, Settings } from "./types";

export async function getSession() {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase, user: null, profile: null as Profile | null };
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  return { supabase, user, profile: profile as Profile | null };
}

export async function requireAdmin() {
  const s = await getSession();
  if (!s.user) redirect("/login");
  if (!s.profile?.active) redirect("/login?inactive=1");
  if (s.profile.role !== "admin") redirect("/closer");
  return s as typeof s & { profile: Profile };
}

export async function requireUser() {
  const s = await getSession();
  if (!s.user) redirect("/login");
  if (!s.profile?.active) redirect("/login?inactive=1");
  return s as typeof s & { profile: Profile };
}

export async function getSettings(supabase: Awaited<ReturnType<typeof supabaseServer>>): Promise<Settings> {
  const { data, error } = await supabase.from("settings").select("*").eq("id", 1).single();
  if (error) throw error;
  return numeric(data) as Settings;
}

/** Postgres numerics arrive as strings; turn the known numeric settings into numbers. */
export function numeric<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const k of ["rate", "term_years", "crane_cost", "price_3bed", "site_costs_3bed", "price_2bed", "site_costs_2bed",
    "our_fee", "overdue_hours", "closer_route_size", "commission_per_sale", "route_auto_uplift_pct", "perf_flag_pct"]) if (k in out && out[k] != null) out[k] = Number(out[k]);
  return out as T;
}
