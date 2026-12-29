/**
 * Fee forecast (admin): fees still to come from open deals by expected NZ month, weighted by Settings stage
 * probabilities, plus fees received to date. All the arithmetic is lib/forecast.ts; this page shows it and the rules.
 */
import Link from "next/link";
import { getSettings, requireAdmin } from "@/lib/session";
import { buildForecast, type ForecastDeal, type ForecastLedger, type ForecastLender, type ForecastSettings } from "@/lib/forecast";
import { money, monthLabel } from "@/lib/commissions";
import { DEAL_STAGE_LABEL } from "@/lib/types";

export const metadata = { title: "Forecast" };
export const dynamic = "force-dynamic";

const short = (a?: string | null) => (a ?? "").replace(/,? Auckland \d{4}$/, "");
const PROB_STAGES = ["signed", "site_check", "finance_submitted", "approved", "funded"] as const;

export default async function ForecastPage() {
  const { supabase } = await requireAdmin();
  const [{ data: deals, error }, { data: lenders }, { data: ledger }, settings] = await Promise.all([
    supabase.from("deals").select("*, sites(address,suburb), profiles:closer_id(name)"),
    supabase.from("lenders").select("id,name,referral_fee"),
    supabase.from("commissions").select("deal_id,kind,amount,status,paid_at,month").in("kind", ["supplier_fee", "lender_fee"]),
    getSettings(supabase),
  ]);
  type Raw = ForecastDeal & { sites: { address: string; suburb: string } | null; profiles: { name: string } | null };
  const n = (v: unknown) => (v == null ? null : Number(v));
  const ds: ForecastDeal[] = ((deals ?? []) as unknown as Raw[]).map(({ sites, profiles, ...d }) => ({
    ...d, our_fee: n(d.our_fee), supplier_fee: n(d.supplier_fee), lender_fee: n(d.lender_fee), address: sites?.address, suburb: sites?.suburb, closer: profiles?.name }));
  const s = settings as unknown as ForecastSettings;
  const f = buildForecast(ds, s, ((lenders ?? []) as ForecastLender[]).map((l) => ({ ...l, referral_fee: n(l.referral_fee) })),
    ((ledger ?? []) as ForecastLedger[]).map((r) => ({ ...r, amount: n(r.amount) })));
  const anyProb = PROB_STAGES.some((k) => n((s as Record<string, unknown>)[`stage_prob_${k}`]) != null);
  const weightedOk = anyProb && f.lines.length > 0;

  return (
    <main className="main" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="pagehead" style={{ marginBottom: 0 }}>
        <div><div className="eyebrow">Fees from deals in the pipeline</div><h1>Forecast</h1></div>
        <Link className="btn" href="/settings#forecast">Stage probabilities</Link>
      </div>
      {error && <p className="err">{error.message}</p>}
      {!anyProb && (
        <div className="card pad" role="status" style={{ background: "var(--coral-soft)", borderColor: "var(--coral)" }}>
          <b>Stage probabilities aren&apos;t set.</b> Set the chance a deal at each stage funds in <Link href="/settings#forecast">Settings → Forecast</Link> to see weighted figures. Until then only unweighted figures (every open deal counted in full) are shown.
        </div>)}
      {anyProb && f.missingProbStages.length > 0 && (
        <div className="card pad small" role="status" style={{ background: "var(--coral-soft)", borderColor: "var(--coral)" }}>
          No probability set for {f.missingProbStages.map((st) => DEAL_STAGE_LABEL[st] ?? st).join(", ")}: {f.noProbDeals} {f.noProbDeals === 1 ? "deal is" : "deals are"} left out of the weighted figures (still in the unweighted ones).
        </div>)}
      <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
        {weightedOk && <div className="kpi dark"><div className="l">Expected, weighted</div><div className="v num">{money(f.weighted)}</div><div className="s">fee × stage probability</div></div>}
        <div className="kpi"><div className="l">Expected, unweighted</div><div className="v num">{money(f.unweighted)}</div><div className="s">{f.lines.length} open {f.lines.length === 1 ? "deal" : "deals"}</div></div>
        <div className="kpi coral"><div className="l">Received to date</div><div className="v num">{money(f.received.total)}</div>
          <div className="s">our fees {money(f.received.ourFees)} · supplier {money(f.received.supplier)} · lender {money(f.received.lender)}</div></div>
      </div>

      <section className="card" style={{ overflowX: "auto" }}>
        <div className="pad" style={{ paddingBottom: 0 }}><h2>By month</h2></div>
        <table className="data" style={{ minWidth: 560 }}>
          <thead><tr><th>Expected month</th><th className="r">Deals</th>{weightedOk && <th className="r">Weighted</th>}<th className="r">Unweighted</th><th className="r">Received that month</th></tr></thead>
          <tbody>
            {f.months.length === 0 && f.received.byMonth.length === 0 && <tr><td colSpan={5} className="empty">No open deals and nothing received yet.</td></tr>}
            {[...new Set([...f.months.map((m) => m.month), ...f.received.byMonth.map((m) => m.month)])].sort().map((k) => {
              const m = f.months.find((x) => x.month === k), r = f.received.byMonth.find((x) => x.month === k);
              return (
                <tr key={k}>
                  <td><b>{k === "unknown" ? "Date not recorded" : monthLabel(k)}</b></td>
                  <td className="r num">{m?.deals ?? "—"}</td>
                  {weightedOk && <td className="r num"><b>{m ? money(m.weighted) : "—"}</b>{m?.unweightedDeals ? <div className="small muted">{m.unweightedDeals} without a probability</div> : null}</td>}
                  <td className="r num">{m ? money(m.unweighted) : "—"}</td>
                  <td className="r num">{r ? money(r.amount) : "—"}</td>
                </tr>);
            })}
          </tbody>
          {f.months.length > 0 && <tfoot><tr><td><b>Total</b></td><td className="r num">{f.lines.length}</td>{weightedOk && <td className="r num"><b>{money(f.weighted)}</b></td>}<td className="r num"><b>{money(f.unweighted)}</b></td><td className="r num"><b>{money(f.received.total)}</b></td></tr></tfoot>}
        </table>
      </section>

      <section className="card" style={{ overflowX: "auto" }}>
        <div className="pad" style={{ paddingBottom: 0 }}><h2>Deal by deal</h2></div>
        <table className="data" style={{ minWidth: 980 }}>
          <thead><tr><th>Deal</th><th>Stage</th><th>Fees still to come</th><th className="r">Total</th><th className="r">Probability</th>{weightedOk && <th className="r">Weighted</th>}<th>Expected</th></tr></thead>
          <tbody>
            {f.lines.length === 0 && <tr><td colSpan={7} className="empty">No open deals with fees still to come.</td></tr>}
            {f.lines.map((l) => (
              <tr key={l.deal.id}>
                <td style={{ minWidth: 150 }}><Link href={`/deals/${l.deal.id}`}><b>{short(l.deal.address) || "Deal"}</b></Link><div className="small muted">{l.deal.suburb} · {l.deal.closer ?? "no closer"}</div></td>
                <td>{DEAL_STAGE_LABEL[l.deal.stage] ?? l.deal.stage}</td>
                <td className="small" style={{ minWidth: 230 }}>{l.parts.map((p) => (
                  <div key={p.part}>{p.label}: {p.amount == null ? <span style={{ color: "var(--coral-dark)", fontWeight: 700 }}>not set</span> : <b>{money(p.amount)}</b>} <span className="muted">({p.how})</span></div>))}</td>
                <td className="r num"><b>{money(l.total)}</b>{l.notSet.length > 0 && <div className="small muted">without {l.notSet.join(", ").toLowerCase()}</div>}</td>
                <td className="r num">{l.prob == null ? <span className="muted">not set</span> : `${l.prob}%`}</td>
                {weightedOk && <td className="r num">{l.weighted == null ? <span className="muted">—</span> : money(l.weighted)}</td>}
                <td className="small"><b>{monthLabel(l.month)}</b>{l.late && <span className="chip coral" style={{ marginLeft: 6 }}>late</span>}<div className="muted">{l.monthHow}</div></td>
              </tr>))}
          </tbody>
        </table>
      </section>

      <div className="card pad small">
        <b>How this is worked out</b>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18, lineHeight: 1.6 }}>
          <li><b>Fees still to come</b> on each open deal (not cancelled) = our fee on the deal (until ticked received) + supplier fee + lender referral fee (until marked received in Commissions).
            Supplier fee: the deal&apos;s, else Settings → Supplier fee default. Lender fee: the deal&apos;s, else the lender&apos;s referral fee, else Settings → Lender fee default. Funded deals use their Commissions rows.
            A part with no number anywhere shows &quot;not set&quot; and is left out of the totals.</li>
          <li><b>Weighted</b> = fees × the Settings → Forecast probability for the deal&apos;s stage (Delivered uses Funded&apos;s). A stage with no probability: its deals are left out of the weighted figures.</li>
          <li><b>Expected month</b> (assumption): the day the deal entered its stage plus the deal alert lines still ahead of it in Settings: site check {s.deal_alert_site_check_days ?? "—"} days, finance {s.deal_alert_finance_days ?? "—"} days, approved to funded {s.deal_alert_approved_days ?? "—"} days.
            Signed counts from signing with all three lines. Fees are assumed to arrive when the deal funds. A date already past is counted in the current month and marked late. Months are NZ months.</li>
          <li><b>Received to date</b> = our fee on deals ticked &quot;Fee received&quot; + supplier and lender fees marked received in Commissions, by the NZ month they were marked.</li>
        </ul>
      </div>
    </main>
  );
}
