import { numeric, requireAdmin } from "@/lib/session";
import TerritoriesApp from "@/components/territories/TerritoriesApp";
import type { Campaign, Profile, Territory } from "@/lib/types";

export const metadata = { title: "Territories" };

export default async function TerritoriesPage() {
  const { supabase } = await requireAdmin();
  const [{ data: ts }, { data: people }, { data: camps }] = await Promise.all([
    supabase.from("territories").select("*").order("name"),
    supabase.from("profiles").select("*").eq("active", true).order("name"),
    supabase.from("campaigns").select("*").order("created_at", { ascending: false }),
  ]);
  return (
    <main className="main flush">
      <TerritoriesApp initialTerritories={(ts ?? []) as Territory[]} closers={(people ?? []).map((p) => numeric(p)) as Profile[]} campaigns={(camps ?? []) as Campaign[]} />
    </main>
  );
}
