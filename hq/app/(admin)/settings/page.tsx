import { getSettings, requireAdmin } from "@/lib/session";
import SettingsForm from "@/components/admin/SettingsForm";
import BriefingsPanel, { type BriefingRow } from "@/components/admin/BriefingsPanel";
import { DAY_NAMES, briefingMode } from "@/lib/briefing";
import MessagesPanel, { type MessageLogRow } from "@/components/admin/MessagesPanel";
import { messagesMode } from "@/lib/providers";
import LendersPanel, { type LenderRow } from "@/components/admin/LendersPanel";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { supabase } = await requireAdmin();
  const settings = await getSettings(supabase);
  // the most recent day's briefings (closer emails first, then the admin summary)
  const last = await supabase.from("briefings").select("day").order("day", { ascending: false }).limit(1);
  const day = (last.data?.[0] as { day: string } | undefined)?.day;
  const rows = day ? ((await supabase.from("briefings").select("id,day,kind,email,subject,html,status,error,provider_id,sent_at,created_at,profiles(name)")
    .eq("day", day).order("kind", { ascending: false }).order("created_at")).data ?? []) : [];
  const msgs = (await supabase.from("messages").select("id,kind,channel,recipient_type,to_address,subject,body,html,status,error,attempts,send_after,created_at,sent_at,provider_id,lead_id,site_id,profiles:recipient_id(name),sites(address)")
    .order("created_at", { ascending: false }).limit(100)).data ?? [];
  const lenders = (await supabase.from("lenders").select("id,name,contact_name,email,phone,referral_fee,active").order("name")).data ?? [];
  const days = (settings.briefing_days ?? [1, 2, 3, 4, 5]).map((d) => DAY_NAMES[Number(d) - 1]).join(", ");
  const schedule = settings.briefing_enabled === false ? "Off (switch on below)" : `${days} at ${settings.briefing_time ?? "07:00"} NZ time`;
  return <>
    <SettingsForm initial={settings} />
    <div className="main" style={{ maxWidth: 900, paddingTop: 0 }}>
      <LendersPanel initial={lenders as LenderRow[]} />
      <BriefingsPanel rows={rows as unknown as BriefingRow[]} mode={briefingMode(process.env)} schedule={schedule} />
      <MessagesPanel rows={msgs as unknown as MessageLogRow[]} mode={messagesMode(process.env)} />
    </div>
  </>;
}
