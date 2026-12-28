import { requireUser } from "@/lib/session";
import CloserShell from "@/components/closer/CloserShell";

export const metadata = { title: "My route" };

export default async function CloserLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireUser();
  return <CloserShell name={profile.name || profile.email || ""} isAdmin={profile.role === "admin"} meId={profile.id}>{children}</CloserShell>;
}
