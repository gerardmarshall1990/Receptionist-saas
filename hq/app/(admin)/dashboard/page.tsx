import { requireAdmin } from "@/lib/session";
import DashboardApp from "@/components/dashboard/DashboardApp";
import type { Campaign, Profile } from "@/lib/types";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const { supabase } = await requireAdmin();
  const [{ data: camps }, { data: people }] = await Promise.all([
    supabase.from("campaigns").select("*").order("created_at", { ascending: false }),
    supabase.from("profiles").select("*").eq("active", true).order("name"),
  ]);
  return <DashboardApp campaigns={(camps ?? []) as Campaign[]} closers={(people ?? []) as Profile[]} />;
}
