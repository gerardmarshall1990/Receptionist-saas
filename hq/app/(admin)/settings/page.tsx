import { getSettings, requireAdmin } from "@/lib/session";
import SettingsForm from "@/components/admin/SettingsForm";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { supabase } = await requireAdmin();
  const settings = await getSettings(supabase);
  return <SettingsForm initial={settings} />;
}
