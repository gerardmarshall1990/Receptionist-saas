import { requireUser } from "@/lib/session";
import MyVisits from "@/components/closer/MyVisits";

export const metadata = { title: "My visits" };
export default async function Page() {
  const { profile } = await requireUser();
  return <MyVisits meId={profile.id} />;
}
