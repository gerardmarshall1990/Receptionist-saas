import { requireAdmin } from "@/lib/session";
import CommissionsApp from "@/components/commissions/CommissionsApp";
import type { LedgerRow } from "@/lib/commissions";

export const metadata = { title: "Commissions" };
export const dynamic = "force-dynamic";

export default async function CommissionsPage() {
  const { supabase } = await requireAdmin();
  const [{ data, error }, { data: people }] = await Promise.all([
    supabase.from("commissions").select("*, deals(funded_at, stage, sites(address, suburb))").order("month", { ascending: false }).order("created_at", { ascending: false }).limit(5000),
    supabase.from("profiles").select("id,name,email").order("name"),
  ]);
  type Raw = LedgerRow & { deals: { funded_at: string | null; stage: string; sites: { address: string; suburb: string } | null } | null };
  const rows: LedgerRow[] = ((data ?? []) as unknown as Raw[]).map(({ deals, ...r }) => ({
    ...r, amount: r.amount == null ? null : Number(r.amount),
    address: deals?.sites?.address ?? null, suburb: deals?.sites?.suburb ?? null, funded_at: deals?.funded_at ?? null,
  }));
  return <CommissionsApp initial={rows} error={error?.message ?? null} people={(people ?? []) as { id: string; name: string; email: string | null }[]} />;
}
