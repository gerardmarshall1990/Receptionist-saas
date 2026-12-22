import { notFound } from "next/navigation";
import { getSettings, numeric, requireAdmin } from "@/lib/session";
import DealEditor from "@/components/admin/DealEditor";
import type { Profile } from "@/lib/types";

export const metadata = { title: "Deal" };

export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireAdmin();
  const { data: deal } = await supabase.from("deals").select("*").eq("id", id).maybeSingle();
  if (!deal) notFound();
  const [{ data: site }, { data: lead }, { data: people }, settings] = await Promise.all([
    supabase.from("sites").select("site_id,address,suburb,fits_3bed,fits_2bed,crane_needed_3bed,crane_needed_2bed,rent_3bed_median,rent_2bed_median").eq("site_id", deal.site_id).maybeSingle(),
    deal.lead_id ? supabase.from("leads").select("name,phone,email,source").eq("id", deal.lead_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("profiles").select("*").order("name"),
    getSettings(supabase),
  ]);
  return <DealEditor deal={deal} site={site} lead={lead} closers={(people ?? []).map((p) => numeric(p)) as Profile[]} settings={settings} />;
}
