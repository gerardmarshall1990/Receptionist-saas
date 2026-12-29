import { getSettings, requireAdmin } from "@/lib/session";
import DashboardApp from "@/components/dashboard/DashboardApp";
import type { Campaign, Profile, Territory } from "@/lib/types";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const { supabase, profile } = await requireAdmin();
  const [{ data: camps }, { data: people }, { data: terrs }, settings] = await Promise.all([
    supabase.from("campaigns").select("*").order("created_at", { ascending: false }),
    supabase.from("profiles").select("*").eq("active", true).order("name"),
    supabase.from("territories").select("id,name,closer_id,campaign_id").order("name"),
    getSettings(supabase).catch(() => null),
  ]);
  return <DashboardApp campaigns={(camps ?? []) as Campaign[]} closers={(people ?? []) as Profile[]}
    territories={(terrs ?? []) as Pick<Territory, "id" | "name" | "closer_id" | "campaign_id">[]} overdueHours={settings?.overdue_hours ?? null} meId={profile.id} routeSettings={settings} />;
}
