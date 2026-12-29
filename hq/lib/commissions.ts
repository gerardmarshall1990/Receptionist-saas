/**
 * Commission ledger: the amounts and the words that explain them. The database works these out when a deal is funded
 * (migration 26, deal_commissions()); these functions use the same rules and the same words, for previews in Settings,
 * the ledger's explanations and tests. Blank inputs stay blank: nothing is assumed.
 */
import { toCsv } from "./csv";

export interface BonusTier { min_funded_in_month: number; bonus_per_deal: number }
export type LedgerKind = "closer" | "supplier_fee" | "lender_fee";
export type LedgerStatus = "pending" | "paid" | "cancelled";
export const KIND_LABEL: Record<LedgerKind, string> = { closer: "Closer commission", supplier_fee: "Supplier fee", lender_fee: "Lender referral fee" };
export const STATUS_LABEL: Record<LedgerStatus, string> = { pending: "Pending", paid: "Paid", cancelled: "Cancelled" };
/** Which way the money goes: we pay closers; suppliers and lenders pay us. */
export const KIND_DIRECTION: Record<LedgerKind, "out" | "in"> = { closer: "out", supplier_fee: "in", lender_fee: "in" };

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2027-04-01" → "Apr 2027" (same as hq_month_label in SQL). */
export const monthLabel = (m: string) => `${MON[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
/** $1,500 or $1,500.50 (same as hq_money in SQL); blank → "not set". */
export function money(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "not set";
  const whole = Math.round(v * 100) % 100 === 0;
  return "$" + Math.abs(v).toLocaleString("en-NZ", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
}

/** Clean tiers: whole minimum >= 1 and bonus >= 0; anything else dropped. Sorted by minimum. */
export function cleanTiers(raw: unknown): BonusTier[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((t) => ({ min_funded_in_month: Number(t?.min_funded_in_month), bonus_per_deal: Number(t?.bonus_per_deal) }))
    .filter((t) => Number.isInteger(t.min_funded_in_month) && t.min_funded_in_month >= 1 && Number.isFinite(t.bonus_per_deal) && t.bonus_per_deal >= 0)
    .sort((a, b) => a.min_funded_in_month - b.min_funded_in_month);
}
/** The tier for the n-th funded deal of the month: the highest minimum reached (ties: the bigger bonus). */
export function tierFor(tiers: BonusTier[], n: number): BonusTier | null {
  let best: BonusTier | null = null;
  for (const t of tiers) if (t.min_funded_in_month <= n && (!best || t.min_funded_in_month > best.min_funded_in_month
    || (t.min_funded_in_month === best.min_funded_in_month && t.bonus_per_deal > best.bonus_per_deal))) best = t;
  return best;
}

/**
 * The closer's commission for a deal funded in `month` (first of the NZ month), their n-th funded deal that month.
 * Base: profile rate when above $0, else Settings default commission, else not set (amount null).
 */
export function closerCommission(o: { profileRate: number | null | undefined; defaultCommission: number | null | undefined; tiers: BonusTier[]; month: string; n: number }):
  { amount: number | null; base: number | null; bonus: number; tier: BonusTier | null; basis: string } {
  const rate = o.profileRate != null && Number(o.profileRate) > 0 ? Number(o.profileRate) : null;
  const dflt = o.defaultCommission != null ? Number(o.defaultCommission) : null;
  const base = rate ?? dflt;
  const src = rate != null ? `Profile rate ${money(rate)}` : dflt != null ? `Default commission (Settings) ${money(dflt)}` : "";
  const tier = tierFor(o.tiers, o.n);
  const ml = monthLabel(o.month);
  if (base == null) return { amount: null, base: null, bonus: tier?.bonus_per_deal ?? 0, tier,
    basis: "Not set: no commission on the closer's profile and no default commission in Settings"
      + (tier ? `. Bonus tier ${tier.min_funded_in_month}+ funded deals in ${ml} (deal ${o.n} that month) would add ${money(tier.bonus_per_deal)}` : "") + "." };
  if (tier) {
    const amount = base + tier.bonus_per_deal;
    return { amount, base, bonus: tier.bonus_per_deal, tier,
      basis: `${src} + bonus tier ${tier.min_funded_in_month}+ funded deals in ${ml} (deal ${o.n} that month): ${money(tier.bonus_per_deal)} = ${money(amount)}` };
  }
  return { amount: base, base, bonus: 0, tier: null,
    basis: src + (o.tiers.length === 0 ? " (no bonus tiers set)" : ` (deal ${o.n} funded in ${ml}; no bonus tier reached)`) };
}

/** Expected supplier fee: the deal's, else the Settings default, else not set. */
export function supplierFee(dealFee: number | null | undefined, dflt: number | null | undefined): { amount: number | null; basis: string; source: "deal" | "default" | null } {
  if (dealFee != null) return { amount: Number(dealFee), basis: `Supplier fee on the deal ${money(Number(dealFee))}`, source: "deal" };
  if (dflt != null) return { amount: Number(dflt), basis: `Supplier fee default (Settings) ${money(Number(dflt))}`, source: "default" };
  return { amount: null, basis: "Not set: no supplier fee on the deal and no supplier fee default in Settings.", source: null };
}
/** Expected lender referral fee: the deal's, else the lender's, else the Settings default, else not set. */
export function lenderFee(dealFee: number | null | undefined, lender: { name: string; referral_fee: number | null } | null | undefined, dflt: number | null | undefined):
  { amount: number | null; basis: string; source: "deal" | "lender" | "default" | null } {
  if (dealFee != null) return { amount: Number(dealFee), basis: `Lender fee on the deal ${money(Number(dealFee))}`, source: "deal" };
  if (lender?.referral_fee != null) return { amount: Number(lender.referral_fee), basis: `${lender.name} referral fee (Settings → Lenders) ${money(Number(lender.referral_fee))}`, source: "lender" };
  if (dflt != null) return { amount: Number(dflt), basis: `Lender fee default (Settings) ${money(Number(dflt))}`, source: "default" };
  return { amount: null, basis: "Not set: no lender fee on the deal, the lender has no referral fee and there is no lender fee default in Settings.", source: null };
}

export interface LedgerRow {
  id: string; deal_id: string; kind: LedgerKind; payee_profile: string | null; payee_name: string | null; amount: number | null;
  basis: string; month: string; status: LedgerStatus; paid_at: string | null; created_at: string;
  address?: string | null; suburb?: string | null; funded_at?: string | null;
}

/** Totals over rows (cancelled left out). Blank amounts are counted, never added. */
export function ledgerTotals(rows: Pick<LedgerRow, "amount" | "status">[]) {
  const t = { pending: 0, paid: 0, notSet: 0, count: 0 };
  for (const r of rows) {
    if (r.status === "cancelled") continue;
    t.count++;
    if (r.amount == null) { t.notSet++; continue; }
    if (r.status === "paid") t.paid += Number(r.amount); else t.pending += Number(r.amount);
  }
  return t;
}

export const LEDGER_CSV_COLUMNS = ["month", "kind", "direction", "payee", "address", "suburb", "deal_id", "funded_at", "amount", "status", "paid_at", "basis"] as const;
/** CSV of ledger rows: one line each, blank amount stays empty (not 0). */
export function ledgerCsv(rows: LedgerRow[]): string {
  return toCsv(rows.map((r) => ({
    month: r.month.slice(0, 7), kind: KIND_LABEL[r.kind], direction: KIND_DIRECTION[r.kind] === "out" ? "we pay" : "we receive",
    payee: r.payee_name ?? "", address: r.address ?? "", suburb: r.suburb ?? "", deal_id: r.deal_id,
    funded_at: r.funded_at ? r.funded_at.slice(0, 10) : "", amount: r.amount == null ? "" : Number(r.amount).toFixed(2),
    status: r.status, paid_at: r.paid_at ? r.paid_at.slice(0, 10) : "", basis: r.basis,
  })), [...LEDGER_CSV_COLUMNS]);
}

/** Group by month (newest first) with pending / paid totals: the closer's earnings page. */
export function byMonth<T extends Pick<LedgerRow, "month" | "amount" | "status">>(rows: T[]) {
  const m = new Map<string, T[]>();
  for (const r of rows) { const k = r.month.slice(0, 10); m.set(k, [...(m.get(k) ?? []), r]); }
  return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, list]) => ({ month, label: monthLabel(month), ...ledgerTotals(list), rows: list }));
}
