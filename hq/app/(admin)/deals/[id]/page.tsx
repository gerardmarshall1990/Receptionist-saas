import { notFound } from "next/navigation";
import { getSettings, numeric, requireAdmin } from "@/lib/session";
import DealEditor from "@/components/admin/DealEditor";
import type { Profile } from "@/lib/types";
import { messagesMode } from "@/lib/providers";
import type { DealLogRow } from "@/components/pipeline/DealLog";
import type { PackLender } from "@/components/pipeline/LenderPackActions";

export const metadata = { title: "Deal" };

export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireAdmin();
  const { data: deal } = await supabase.from("deals").select("*").eq("id", id).maybeSingle();
  if (!deal) notFound();
  const [{ data: site }, { data: lead }, { data: people }, settings, { data: lenders }, { data: log }, { data: ages }] = await Promise.all([
    supabase.from("sites").select("site_id,address,suburb,fits_3bed,fits_2bed,crane_needed_3bed,crane_needed_2bed,rent_3bed_median,rent_2bed_median").eq("site_id", deal.site_id).maybeSingle(),
    deal.lead_id ? supabase.from("leads").select("name,phone,email,source").eq("id", deal.lead_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("profiles").select("*").order("name"),
    getSettings(supabase),
    supabase.from("lenders").select("id,name,contact_name,email,phone,active").order("name"),
    supabase.from("deal_log").select("id,kind,note,created_at,from_stage,to_stage,profiles:created_by(name),messages:message_id(status,error,to_address,sent_at)").eq("deal_id", id).order("created_at", { ascending: false }).limit(100),
    supabase.rpc("deal_stage_age"),
  ]);
  const age = ((ages ?? []) as { deal_id: string; days_in_stage: number | null; limit_days: number | null; stuck: boolean }[]).find((a) => a.deal_id === id) ?? null;
  return <DealEditor deal={deal} site={site} lead={lead} closers={(people ?? []).map((p) => numeric(p)) as Profile[]} settings={settings}
    lenders={(lenders ?? []) as PackLender[]} log={(log ?? []) as unknown as DealLogRow[]} age={age} mailMode={messagesMode(process.env).email.live ? "live" : "preview"} />;
}
