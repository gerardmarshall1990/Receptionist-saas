import { requireAdmin } from "@/lib/session";
import AdminNav from "@/components/AdminNav";
import GlobalSearch from "@/components/search/GlobalSearch";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireAdmin();
  return (
    <div className="shell">
      <AdminNav name={profile.name || profile.email || "Admin"} />
      <div className="hq-content">
        <GlobalSearch />
        {children}
      </div>
    </div>
  );
}
