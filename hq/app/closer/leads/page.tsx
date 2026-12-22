import { requireUser } from "@/lib/session";
import MyLeads from "@/components/closer/MyLeads";

export const metadata = { title: "My leads" };
export default async function Page() {
  const { profile } = await requireUser();
  return <MyLeads meId={profile.id} />;
}
