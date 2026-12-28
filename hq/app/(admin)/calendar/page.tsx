import { requireAdmin } from "@/lib/session";
import VisitsCalendar from "@/components/team/VisitsCalendar";

export const metadata = { title: "Visits calendar" };

export default async function CalendarPage() {
  const { supabase, profile } = await requireAdmin();
  const { data: people } = await supabase.from("profiles").select("id,name,email").eq("active", true).order("name");
  return (
    <main className="main">
      <div className="pagehead">
        <div><div className="eyebrow">Booked site checks</div><h1>Visits calendar</h1></div>
      </div>
      <VisitsCalendar mode="admin" meId={profile.id} closers={people ?? []} />
    </main>
  );
}
