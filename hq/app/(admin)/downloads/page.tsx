import { requireAdmin } from "@/lib/session";
import DownloadsApp from "@/components/admin/DownloadsApp";

export const metadata = { title: "Offers and mailers" };

export default async function DownloadsPage() {
  const { supabase } = await requireAdmin();
  const [{ data: closers }, { data: territories }, { data: batches }, { data: jobs }] = await Promise.all([
    supabase.from("profiles").select("id,name,role,active").order("name"),
    supabase.from("territories").select("id,name,closer_id").order("name"),
    supabase.from("mailer_batches").select("id,name,site_ids,pdf_url,created_at").order("created_at", { ascending: false }),
    supabase.from("jobs").select("*").order("created_at", { ascending: false }).limit(50),
  ]);
  return <DownloadsApp closers={closers ?? []} territories={territories ?? []} batches={batches ?? []} initialJobs={jobs ?? []} />;
}
