import { getSettings, requireAdmin } from "@/lib/session";
import SettingsForm from "@/components/admin/SettingsForm";
import BriefingsPanel, { type BriefingRow } from "@/components/admin/BriefingsPanel";
import { DAY_NAMES, briefingMode } from "@/lib/briefing";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { supabase } = await requireAdmin();
  const settings = await getSettings(supabase);
  // the most recent day's briefings (closer emails first, then the admin summary)
  const last = await supabase.from("briefings").select("day").order("day", { ascending: false }).limit(1);
  const day = (last.data?.[0] as { day: string } | undefined)?.day;
  const rows = day ? ((await supabase.from("briefings").select("id,day,kind,email,subject,html,status,error,provider_id,sent_at,created_at,profiles(name)")
    .eq("day", day).order("kind", { ascending: false }).order("created_at")).data ?? []) : [];
  const days = (settings.briefing_days ?? [1, 2, 3, 4, 5]).map((d) => DAY_NAMES[Number(d) - 1]).join(", ");
  const schedule = settings.briefing_enabled === false ? "Off (switch on below)" : `${days} at ${settings.briefing_time ?? "07:00"} NZ time`;
  return <>
    <SettingsForm initial={settings} />
    <div className="main" style={{ maxWidth: 900, paddingTop: 0 }}>
      <BriefingsPanel rows={rows as unknown as BriefingRow[]} mode={briefingMode(process.env)} schedule={schedule} />
    </div>
  </>;
}
