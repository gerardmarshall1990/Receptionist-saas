import { getSettings, requireAdmin } from "@/lib/session";
import LeadsApp, { type LeadRow } from "@/components/admin/LeadsApp";
import type { Profile } from "@/lib/types";

export const metadata = { title: "Leads" };

export default async function LeadsPage() {
  const { supabase, profile } = await requireAdmin();
  const [{ data }, { data: people }, settings] = await Promise.all([
    supabase.from("leads").select("*, sites(address, suburb)").order("created_at", { ascending: false }).limit(5000),
    supabase.from("profiles").select("*").eq("active", true).order("name"),
    getSettings(supabase),
  ]);
  const rows = ((data ?? []) as (LeadRow & { sites: { address: string; suburb: string } | null })[])
    .map(({ sites, ...l }) => ({ ...l, address: sites?.address ?? null, suburb: sites?.suburb ?? null }));
  return <LeadsApp initial={rows} closers={(people ?? []) as Profile[]} overdueHours={settings.overdue_hours} meId={profile.id} />;
}
