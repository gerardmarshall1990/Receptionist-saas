/**
 * Closer → Earnings: the signed-in closer's own commission rows (RLS: closers read only their own closer rows),
 * by NZ month with pending and paid totals, and how each amount was worked out.
 */
import { requireUser } from "@/lib/session";
import { byMonth, money, STATUS_LABEL, type LedgerRow } from "@/lib/commissions";

export const metadata = { title: "My earnings" };
export const dynamic = "force-dynamic";

const short = (a?: string | null) => (a ?? "").replace(/,? Auckland \d{4}$/, "");
const day = (t: string | null | undefined) => (t ? new Date(t).toLocaleDateString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short" }) : "—");

export default async function EarningsPage() {
  const { supabase, profile } = await requireUser();
  const { data, error } = await supabase.from("commissions").select("id,deal_id,kind,amount,basis,month,status,paid_at,created_at,deals(funded_at,sites(address,suburb))")
    .eq("kind", "closer").eq("payee_profile", profile.id).order("month", { ascending: false }).order("created_at", { ascending: false });
  type Raw = LedgerRow & { deals: { funded_at: string | null; sites: { address: string; suburb: string } | null } | null };
  const rows = ((data ?? []) as unknown as Raw[]).map((r) => ({ ...r, amount: r.amount == null ? null : Number(r.amount) }));
  const months = byMonth(rows);
  const all = months.reduce((t, m) => ({ pending: t.pending + m.pending, paid: t.paid + m.paid, notSet: t.notSet + m.notSet }), { pending: 0, paid: 0, notSet: 0 });
  return (
    <div>
      <h1 style={{ fontSize: 22, marginBottom: 10 }}>My earnings</h1>
      {error && <p className="err">{error.message}</p>}
      <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 14 }}>
        <div className="kpi coral"><div className="l">To be paid</div><div className="v num">{money(all.pending)}</div><div className="s">{all.notSet ? `+ ${all.notSet} amount${all.notSet === 1 ? "" : "s"} not set yet` : "pending"}</div></div>
        <div className="kpi dark"><div className="l">Paid</div><div className="v num">{money(all.paid)}</div><div className="s">all time</div></div>
      </div>
      {months.length === 0 && <div className="card pad muted">No commission yet. It appears here when one of your deals is funded.</div>}
      {months.map((m) => (
        <section key={m.month} className="card pad" style={{ marginBottom: 12 }}>
          <div className="spread" style={{ alignItems: "baseline" }}>
            <h2 style={{ fontSize: 18 }}>{m.label}</h2>
            <span className="small"><b>{money(m.pending)}</b> pending · <b>{money(m.paid)}</b> paid</span>
          </div>
          <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
            {m.rows.map((r) => (
              <li key={r.id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0", opacity: r.status === "cancelled" ? 0.6 : 1 }}>
                <div className="spread" style={{ alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0 }}>
                    <b style={{ overflowWrap: "anywhere" }}>{short(r.deals?.sites?.address) || "Deal"}</b>
                    <div className="small muted">Funded {day(r.deals?.funded_at)}{r.paid_at ? ` · paid ${day(r.paid_at)}` : ""}</div>
                  </div>
                  <div style={{ textAlign: "right", flex: "none" }}>
                    <b className="num">{r.amount == null ? <span className="muted">Not set yet</span> : money(r.amount)}</b>
                    <div><span className={`chip ${r.status === "paid" ? "t1" : r.status === "cancelled" ? "dark" : "coral"}`}>{STATUS_LABEL[r.status]}</span></div>
                  </div>
                </div>
                <div className="small muted" style={{ marginTop: 4 }}>{r.basis}</div>
              </li>))}
          </ul>
        </section>))}
      <p className="small muted">Commission is added when a deal you closed is funded. Questions about an amount: ask the office.</p>
    </div>
  );
}
