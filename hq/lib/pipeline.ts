/**
 * Pipeline board logic (pure, unit-tested): stage columns, card order, days-in-stage labels and which moves are allowed.
 *
 * Cooling-off (migrations 22/23, trigger deal_cooling_off): until deals.cooling_off_until has passed (NZ date) a deal can
 * be signed, have its site check or be cancelled, but not move to finance submitted, approved, funded or delivered,
 * whatever stage it is in now. The board greys those columns out; the database refuses them anyway.
 */
import { addDays, dayLabel, nzToday } from "./calendar";
import { DEAL_STAGES, DEAL_STAGE_LABEL } from "./types";

export type Stage = (typeof DEAL_STAGES)[number];
/** Stages a deal may move to while cooling-off runs. */
export const COOLING_OK: readonly string[] = ["signed", "site_check", "cancelled"];

export interface BoardDeal {
  id: string; stage: string; address: string; suburb: string; product: string; closer_id: string | null; closer: string | null;
  all_in_cost: number | null; our_fee: number | null; cooling_off_until: string | null; signed_at: string | null;
  /** from deal_stage_age() */
  entered_at: string | null; days: number | null; limit: number | null; stuck: boolean;
}

/** Cooling-off still running on `today` (NZ day key)? */
export function coolingRuns(d: Pick<BoardDeal, "cooling_off_until" | "stage">, today = nzToday()): boolean {
  return !!d.cooling_off_until && d.stage !== "cancelled" && today <= d.cooling_off_until.slice(0, 10);
}

/** Can this deal be dropped on `to`? The reason says why not (shown on the column and the card menu). */
export function moveCheck(d: Pick<BoardDeal, "stage" | "cooling_off_until">, to: string, today = nzToday()): { ok: boolean; reason?: string } {
  if (!(DEAL_STAGES as readonly string[]).includes(to)) return { ok: false, reason: "Unknown stage" };
  if (to === d.stage) return { ok: false, reason: "Already here" };
  const until = d.cooling_off_until?.slice(0, 10);
  if (until && today <= until && !COOLING_OK.includes(to)) {
    const day = (x: string) => dayLabel(x).replace(",", "");
    return { ok: false, reason: `Cooling-off until ${day(until)}: it can move to ${DEAL_STAGE_LABEL[to]} from ${day(addDays(until, 1))}` };
  }
  return { ok: true };
}

/** "Today", "1 day", "12 days". */
export function daysLabel(days: number | null | undefined): string {
  if (days == null || !Number.isFinite(days)) return "—";
  if (days <= 0) return "Today";
  return days === 1 ? "1 day" : `${days} days`;
}
/** The card's stage-age line and its tone: red "Stuck · 6 days (limit 5)" past the alert line, else "6 days in stage". */
export function ageLine(d: Pick<BoardDeal, "days" | "limit" | "stuck">): { text: string; tone: "stuck" | "plain" } {
  if (d.stuck && d.days != null && d.limit != null) return { text: `Stuck · ${daysLabel(d.days)} (limit ${d.limit})`, tone: "stuck" };
  const base = d.days == null ? "—" : d.days <= 0 ? "In stage since today" : `${daysLabel(d.days)} in stage`;
  return { text: d.limit != null ? `${base} · limit ${d.limit}` : base, tone: "plain" };
}

/** Whole days since an instant (as deal_stage_age counts: floor of elapsed / 24 h). */
export function daysSince(at: string | null, now = Date.now()): number | null {
  if (!at) return null;
  const t = Date.parse(at);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86400000)) : null;
}

/** Cards in each column: stuck first (most days over the line first), then longest in stage, then address. */
export function sortCards(a: BoardDeal, b: BoardDeal): number {
  if (a.stuck !== b.stuck) return a.stuck ? -1 : 1;
  const over = (d: BoardDeal) => (d.days ?? 0) - (d.limit ?? 0);
  if (a.stuck && b.stuck && over(a) !== over(b)) return over(b) - over(a);
  if ((a.days ?? -1) !== (b.days ?? -1)) return (b.days ?? -1) - (a.days ?? -1);
  return a.address.localeCompare(b.address, "en-NZ", { numeric: true });
}

export interface Column { stage: Stage; label: string; deals: BoardDeal[]; count: number; value: number; fees: number; stuck: number }
/** One column per stage in pipeline order (empty ones included), each with its count, total all-in value and fees. */
export function groupByStage(deals: BoardDeal[]): Column[] {
  return DEAL_STAGES.map((stage) => {
    const ds = deals.filter((d) => d.stage === stage).sort(sortCards);
    return {
      stage, label: DEAL_STAGE_LABEL[stage], deals: ds, count: ds.length,
      value: ds.reduce((s, d) => s + (Number(d.all_in_cost) || 0), 0),
      fees: ds.reduce((s, d) => s + (Number(d.our_fee) || 0), 0),
      stuck: ds.filter((d) => d.stuck).length,
    };
  });
}

export interface AlertLines { deal_alert_site_check_days?: number | null; deal_alert_finance_days?: number | null; deal_alert_approved_days?: number | null }
/** The alert line (days) for a stage, from Settings → Deal alerts; null for stages that are never "stuck". */
export function stageLimit(stage: string, s: AlertLines): number | null {
  const v = stage === "site_check" ? s.deal_alert_site_check_days : stage === "finance_submitted" ? s.deal_alert_finance_days
    : stage === "approved" ? s.deal_alert_approved_days : null;
  return v == null ? null : Number(v);
}
/** The deal as the board shows it straight after a move (before the server's copy comes back). */
export function moved(d: BoardDeal, to: string, lines: AlertLines, now = new Date()): BoardDeal {
  return { ...d, stage: to, entered_at: now.toISOString(), days: 0, stuck: false, limit: stageLimit(to, lines) };
}

/** Narrow the board: closer id ("" = everyone, "none" = no closer) and free text over address, suburb and closer. */
export function filterDeals(deals: BoardDeal[], f: { closer?: string; q?: string }): BoardDeal[] {
  const q = (f.q ?? "").trim().toLowerCase();
  return deals.filter((d) => (!f.closer || (f.closer === "none" ? !d.closer_id : d.closer_id === f.closer))
    && (!q || `${d.address} ${d.suburb} ${d.closer ?? ""}`.toLowerCase().includes(q)));
}
