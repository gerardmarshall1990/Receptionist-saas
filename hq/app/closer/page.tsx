import { Suspense } from "react";
import { getSettings, requireUser } from "@/lib/session";
import CloserApp from "@/components/closer/CloserApp";

export default async function CloserPage() {
  const { supabase, profile } = await requireUser();
  const settings = await getSettings(supabase).catch(() => null);
  return <Suspense><CloserApp settings={settings} meId={profile.id} name={profile.name || ""} /></Suspense>;
}
