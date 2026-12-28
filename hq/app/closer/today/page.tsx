import { requireUser } from "@/lib/session";
import Today from "@/components/closer/Today";

export const metadata = { title: "Today" };
export default async function Page() {
  const { profile } = await requireUser();
  return <Today meId={profile.id} />;
}
