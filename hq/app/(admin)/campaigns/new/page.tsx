import { getSettings, numeric, requireAdmin } from "@/lib/session";
import CampaignBuilder from "@/components/campaigns/CampaignBuilder";
import type { Campaign, Profile, Territory } from "@/lib/types";
import type { SavedView } from "@/lib/views";

export const metadata = { title: "New campaign" };

/** /campaigns/new?<map filters>&sort=…  (the map/list "Create campaign" button) or ?saved=<saved view id>. */
export default async function NewCampaignPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { supabase } = await requireAdmin();
  const [settings, { data: people }, { data: ts }, { data: camps }, { data: views }] = await Promise.all([
    getSettings(supabase),
    supabase.from("profiles").select("*").eq("active", true).order("name"),
    supabase.from("territories").select("*").order("name"),
    supabase.from("campaigns").select("*").order("created_at", { ascending: false }),
    supabase.from("saved_views").select("*").order("name"),
  ]);
  const initial: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v) initial[k] = v;
  return (
    <main className="main flush">
      <CampaignBuilder settings={settings} people={(people ?? []).map((p) => numeric(p)) as Profile[]}
        territories={(ts ?? []) as Territory[]} campaigns={(camps ?? []) as Campaign[]} views={(views ?? []) as SavedView[]} initial={initial} />
    </main>
  );
}
