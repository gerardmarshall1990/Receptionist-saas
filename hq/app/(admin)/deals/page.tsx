import Link from "next/link";
import { requireAdmin } from "@/lib/session";
import { nzd } from "@/lib/finance";
import { DEAL_STAGE_LABEL } from "@/lib/types";
import CoolingOff from "@/components/admin/CoolingOff";

export const metadata = { title: "Deals" };

export default async function DealsPage() {
  const { supabase } = await requireAdmin();
  const [{ data: deals }, { data: comm }] = await Promise.all([
    supabase.from("deals").select("*, sites(address, suburb), profiles:closer_id(name, email)").order("created_at", { ascending: false }),
    supabase.rpc("commissions"),
  ]);
  type D = { id: string; product: string; stage: string; our_fee: number | null; closer_commission: number | null; fee_paid: boolean; commission_paid: boolean; supplier: string | null; lender: string | null; signed_at: string | null; cooling_off_until: string | null; sites: { address: string; suburb: string } | null; profiles: { name: string; email: string } | null };
  const rows = (deals ?? []) as D[];
  return (
    <main className="main">
      <div className="pagehead"><div><div className="eyebrow">{rows.length} {rows.length === 1 ? "deal" : "deals"}</div><h1>Deals</h1></div><div className="row" style={{ gap: 8 }}><Link className="btn primary" href="/deals/pipeline">Pipeline board</Link><a className="btn" href="/api/export/deals">Export CSV</a></div></div>
      <div className="card" style={{ marginBottom: 16, overflowX: "auto" }}>
        <table className="data">
          <thead><tr><th>Signed</th><th>Address</th><th>Product</th><th>Closer</th><th>Stage</th><th>Supplier</th><th>Lender</th><th>Our fee</th><th>Commission</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={9} className="empty">No deals yet. Create one from a lead.</td></tr>}
            {rows.map((d) => (
              <tr key={d.id}>
                <td className="small">{d.signed_at ? new Date(d.signed_at).toLocaleDateString("en-NZ") : "—"}</td>
                <td><Link href={`/deals/${d.id}`}><b>{d.sites?.address ?? "—"}</b></Link><div className="small muted">{d.sites?.suburb}</div></td>
                <td>{d.product === "3bed" ? "3-bed" : "2-bed"}</td>
                <td>{d.profiles?.name || d.profiles?.email || "—"}</td>
                <td><span className={`chip ${d.stage === "funded" ? "t1" : d.stage === "cancelled" ? "dark" : "coral"}`}>{DEAL_STAGE_LABEL[d.stage]}</span> <CoolingOff deal={d} /></td>
                <td className="small">{d.supplier ?? "—"}</td><td className="small">{d.lender ?? "—"}</td>
                <td className="num">{nzd(d.our_fee)} {d.fee_paid && <span className="chip t1">paid</span>}</td>
                <td className="num">{nzd(d.closer_commission)} {d.commission_paid && <span className="chip t1">paid</span>}</td>
              </tr>))}
          </tbody>
        </table>
      </div>
      <div className="card">
        <div className="pad spread"><h2>Commission owed per closer</h2><a className="btn sm" href="/api/export/commissions">Export CSV</a></div>
        <table className="data">
          <thead><tr><th>Closer</th><th>Deals</th><th>Earned</th><th>Paid</th><th>Owed</th></tr></thead>
          <tbody>
            {((comm ?? []) as { closer_id: string; name: string; deals: number; earned: number; paid: number; owed: number }[]).map((c) => (
              <tr key={c.closer_id}><td><Link href={`/team/${c.closer_id}`}>{c.name}</Link></td><td className="num">{c.deals}</td>
                <td className="num">{nzd(Number(c.earned))}</td><td className="num">{nzd(Number(c.paid))}</td>
                <td className="num" style={{ fontWeight: 800, color: Number(c.owed) ? "var(--coral-dark)" : undefined }}>{nzd(Number(c.owed))}</td></tr>))}
          </tbody>
        </table>
        <p className="small muted pad" style={{ margin: 0 }}>Earned = commission on every deal that isn&apos;t cancelled. Owed = earned and not yet marked paid.</p>
      </div>
    </main>
  );
}
