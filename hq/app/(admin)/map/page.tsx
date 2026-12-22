import { Suspense } from "react";
import { getSettings, numeric, requireAdmin } from "@/lib/session";
import MapApp from "@/components/map/MapApp";
import type { Profile, Territory } from "@/lib/types";

export const metadata = { title: "Map" };

export default async function MapPage() {
  const { supabase, profile } = await requireAdmin();
  const [settings, { data: people }, { data: territories }] = await Promise.all([
    getSettings(supabase),
    supabase.from("profiles").select("*").eq("active", true).order("name"),
    supabase.from("territories").select("*").order("name"),
  ]);
  return (
    <main className="main flush">
      <Suspense>
        <MapApp settings={settings} closers={(people ?? []).map((p) => numeric(p)) as Profile[]}
          territories={(territories ?? []) as Territory[]} meId={profile.id} />
      </Suspense>
    </main>
  );
}
