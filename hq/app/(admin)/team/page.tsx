import { requireAdmin } from "@/lib/session";
import TeamApp from "@/components/admin/TeamApp";
import type { Profile } from "@/lib/types";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const { supabase, profile } = await requireAdmin();
  const [{ data: people }, { data: dash }] = await Promise.all([
    supabase.from("profiles").select("*").order("active", { ascending: false }).order("name"),
    supabase.rpc("dashboard", { p_campaign: null, p_since: null }),
  ]);
  const stats = Object.fromEntries(((dash?.leaderboard ?? []) as ({ id: string } & Record<string, never>)[]).map((r) => [r.id, r]));
  return <TeamApp people={(people ?? []) as Profile[]} stats={stats as never} meId={profile.id} />;
}
