/**
 * Fee forecast: what each open deal should still bring in, when, and weighted by the chance it gets there.
 *
 * Expected fee per deal = our fee (deal) + supplier fee + lender referral fee, each only while not yet received.
 *   - Funded deals: supplier / lender fees come from the commission ledger row (pending rows; paid ones are received).
 *   - Earlier stages: supplier fee = deal, else Settings default; lender fee = deal, else lender, else Settings default.
 *   - A part with no number anywhere is "not set": listed, never added.
 * Weight = Settings stage probability for the deal's stage (Delivered uses Funded's). Not set → the deal is left out of
 *   the weighted totals (it still counts in the unweighted ones).
 * Expected month = the day the deal entered its stage + the stage alert lines still ahead of it (Settings → deal alerts):
 *   Signed / Site check: + site check + finance + approved-to-funded days; Finance submitted: + finance + approved days;
 *   Approved: + approved days; Funded / Delivered: the funding date. Fees are assumed to arrive when the deal funds.
 *   A date already past lands in the current NZ month (still to come, just late).
 */
import { lenderFee, supplierFee } from "./commissions";
import { nzParts } from "./time";

export const PROB_KEYS = {
  signed: "stage_prob_signed", site_check: "stage_prob_site_check", finance_submitted: "stage_prob_finance_submitted",
  approved: "stage_prob_approved", funded: "stage_prob_funded", delivered: "stage_prob_funded",
} as const;
export type OpenStage = keyof typeof PROB_KEYS;

export interface ForecastSettings {
  deal_alert_site_check_days?: number | null; deal_alert_finance_days?: number | null; deal_alert_approved_days?: number | null;
  stage_prob_signed?: number | null; stage_prob_site_check?: number | null; stage_prob_finance_submitted?: number | null;
  stage_prob_approved?: number | null; stage_prob_funded?: number | null;
  supplier_fee_default?: number | null; lender_fee_default?: number | null;
}
export interface ForecastDeal {
  id: string; stage: string; our_fee: number | null; fee_paid: boolean; fee_paid_at?: string | null;
  supplier_fee: number | null; lender_fee: number | null; lender_id: string | null;
  signed_at: string | null; site_check_at: string | null; finance_submitted_at: string | null; approved_at: string | null;
  funded_at: string | null; delivered_at: string | null; created_at?: string | null;
  /** when the deal entered its current stage (pipeline board, migration 25); falls back to the stage's own date */
  stage_entered_at?: string | null;
  address?: string | null; suburb?: string | null; closer?: string | null;
}
export interface ForecastLender { id: string; name: string; referral_fee: number | null }
export interface ForecastLedger { deal_id: string; kind: string; amount: number | null; status: string; paid_at: string | null; month: string }

export interface FeePart { part: "our_fee" | "supplier_fee" | "lender_fee"; label: string; amount: number | null; how: string }
export interface ForecastLine {
  deal: ForecastDeal; parts: FeePart[]; total: number; notSet: string[]; prob: number | null; weighted: number | null;
  entered: string | null; expectedDay: string; month: string; late: boolean; monthHow: string;
}

const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
const DAY = 86400e3;
const addDays = (iso: string, d: number) => new Date(Date.parse(iso) + d * DAY).toISOString();
export const nzMonth = (iso: string) => nzParts(iso).day.slice(0, 7) + "-01";

/** Days still ahead of a deal in this stage before it funds, and the words for it. */
export function daysAhead(stage: string, s: ForecastSettings): { days: number; how: string } {
  const sc = num(s.deal_alert_site_check_days) ?? 0, fi = num(s.deal_alert_finance_days) ?? 0, ap = num(s.deal_alert_approved_days) ?? 0;
  switch (stage) {
    case "signed": case "site_check": return { days: sc + fi + ap, how: `+ site check ${sc} + finance ${fi} + approved-to-funded ${ap} days` };
    case "finance_submitted": return { days: fi + ap, how: `+ finance ${fi} + approved-to-funded ${ap} days` };
    case "approved": return { days: ap, how: `+ approved-to-funded ${ap} days` };
    default: return { days: 0, how: "funding date" };
  }
}
const entered = (d: ForecastDeal): string | null => {
  if (d.stage !== "funded" && d.stage !== "delivered" && d.stage_entered_at) return d.stage_entered_at;
  switch (d.stage) {
    case "signed": return d.signed_at ?? d.created_at ?? null;
    case "site_check": return d.site_check_at ?? d.signed_at ?? null;
    case "finance_submitted": return d.finance_submitted_at;
    case "approved": return d.approved_at;
    case "funded": return d.funded_at;
    case "delivered": return d.funded_at ?? d.delivered_at;
    default: return null;
  }
};

export function forecastLine(d: ForecastDeal, s: ForecastSettings, lenders: Map<string, ForecastLender>, ledger: ForecastLedger[], now: string = new Date().toISOString()): ForecastLine | null {
  if (!(d.stage in PROB_KEYS)) return null; // cancelled
  const funded = d.stage === "funded" || d.stage === "delivered";
  const parts: FeePart[] = [];
  if (!d.fee_paid) parts.push({ part: "our_fee", label: "Our fee", amount: num(d.our_fee), how: d.our_fee != null ? "on the deal" : "not set on the deal" });
  const row = (k: string) => ledger.find((r) => r.deal_id === d.id && r.kind === k);
  for (const k of ["supplier_fee", "lender_fee"] as const) {
    const label = k === "supplier_fee" ? "Supplier fee" : "Lender fee";
    const r = funded ? row(k) : undefined;
    if (r) { if (r.status === "pending") parts.push({ part: k, label, amount: num(r.amount), how: r.amount != null ? "commission ledger" : "not set in the ledger" }); continue; }
    const f = k === "supplier_fee" ? supplierFee(num(d.supplier_fee), num(s.supplier_fee_default))
      : lenderFee(num(d.lender_fee), d.lender_id ? lenders.get(d.lender_id) : null, num(s.lender_fee_default));
    parts.push({ part: k, label, amount: f.amount, how: f.amount == null ? "not set" : f.source === "deal" ? "on the deal" : f.source === "lender" ? "lender's referral fee" : "Settings default" });
  }
  if (parts.length === 0) return null; // everything received
  const total = parts.reduce((t, p) => t + (p.amount ?? 0), 0);
  const notSet = parts.filter((p) => p.amount == null).map((p) => p.label);
  const prob = num(s[PROB_KEYS[d.stage as OpenStage]]);
  const e = entered(d);
  const ahead = daysAhead(d.stage, s);
  const expected = e ? addDays(e, ahead.days) : now;
  const today = nzParts(now).day;
  const expDay = nzParts(expected).day;
  const late = expDay < today;
  const month = late ? today.slice(0, 7) + "-01" : expDay.slice(0, 7) + "-01";
  const monthHow = !e ? "no stage date: counted this month"
    : (ahead.days ? `entered ${stageWord(d.stage)} ${dayWords(nzParts(e).day)} ${ahead.how} = ${dayWords(expDay)}` : `funded ${dayWords(expDay)}`)
      + (late ? " (past: counted this month)" : "");
  return { deal: d, parts, total, notSet, prob, weighted: prob == null ? null : (total * prob) / 100, entered: e, expectedDay: expDay, month, late, monthHow };
}
const stageWord = (s: string) => s.replace(/_/g, " ");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2027-03-09" → "9 Mar 2027" */
export const dayWords = (day: string) => `${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

export interface ForecastMonth { month: string; deals: number; unweighted: number; weighted: number; unweightedDeals: number }
export interface Forecast {
  lines: ForecastLine[]; months: ForecastMonth[]; unweighted: number; weighted: number; missingProbStages: string[]; noProbDeals: number;
  received: { total: number; ourFees: number; supplier: number; lender: number; byMonth: { month: string; amount: number }[] };
}

export function buildForecast(deals: ForecastDeal[], s: ForecastSettings, lenders: ForecastLender[], ledger: ForecastLedger[], now: string = new Date().toISOString()): Forecast {
  const lm = new Map(lenders.map((l) => [l.id, l]));
  const lines = deals.map((d) => forecastLine(d, s, lm, ledger, now)).filter((x): x is ForecastLine => !!x)
    .sort((a, b) => a.month.localeCompare(b.month) || a.expectedDay.localeCompare(b.expectedDay));
  const mm = new Map<string, ForecastMonth>();
  for (const l of lines) {
    const m = mm.get(l.month) ?? { month: l.month, deals: 0, unweighted: 0, weighted: 0, unweightedDeals: 0 };
    m.deals++; m.unweighted += l.total;
    if (l.weighted == null) m.unweightedDeals++; else m.weighted += l.weighted;
    mm.set(l.month, m);
  }
  const months = [...mm.values()].sort((a, b) => a.month.localeCompare(b.month));
  const stagesUsed = [...new Set(lines.map((l) => l.deal.stage))];
  const missingProbStages = stagesUsed.filter((st) => num(s[PROB_KEYS[st as OpenStage]]) == null);
  // received to date: our fee on deals marked received + paid supplier / lender ledger rows
  const recv = new Map<string, number>();
  let ourFees = 0, supplier = 0, lender = 0;
  for (const d of deals) if (d.fee_paid && d.our_fee != null) {
    ourFees += Number(d.our_fee);
    const k = d.fee_paid_at ? nzMonth(d.fee_paid_at) : "unknown"; recv.set(k, (recv.get(k) ?? 0) + Number(d.our_fee));
  }
  for (const r of ledger) if (r.status === "paid" && r.amount != null && (r.kind === "supplier_fee" || r.kind === "lender_fee")) {
    if (r.kind === "supplier_fee") supplier += Number(r.amount); else lender += Number(r.amount);
    const k = r.paid_at ? nzMonth(r.paid_at) : r.month; recv.set(k, (recv.get(k) ?? 0) + Number(r.amount));
  }
  return {
    lines, months, missingProbStages, noProbDeals: lines.filter((l) => l.weighted == null).length,
    unweighted: lines.reduce((t, l) => t + l.total, 0), weighted: lines.reduce((t, l) => t + (l.weighted ?? 0), 0),
    received: { total: ourFees + supplier + lender, ourFees, supplier, lender,
      byMonth: [...recv.entries()].map(([month, amount]) => ({ month, amount })).sort((a, b) => a.month.localeCompare(b.month)) },
  };
}
