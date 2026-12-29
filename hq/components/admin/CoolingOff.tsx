/**
 * "Cooling-off until Mon 12 Jan" on a signed deal (deals.cooling_off_until, migration 22: 5 NZ working days after
 * signing, Settings). While it runs the deal can have its site check or be cancelled; the database refuses finance,
 * approval, funding and delivery (migration 23).
 */
import { dayLabel, nzToday } from "@/lib/calendar";

export function coolingActive(d: { stage: string; cooling_off_until?: string | null }, today = nzToday()): boolean {
  return (d.stage === "signed" || d.stage === "site_check") && !!d.cooling_off_until && today <= d.cooling_off_until.slice(0, 10);
}
export const coolingLabel = (until: string) => `Cooling-off until ${dayLabel(until.slice(0, 10), { weekday: "short", day: "numeric", month: "short", year: "numeric" })}`;

export default function CoolingOff({ deal, long = false }: { deal: { stage: string; cooling_off_until?: string | null }; long?: boolean }) {
  if (!coolingActive(deal)) return null;
  const until = deal.cooling_off_until!;
  return long ? (
    <div className="card pad" role="status" style={{ background: "var(--coral-soft)", borderColor: "var(--coral)", marginBottom: 14 }}>
      <b>{coolingLabel(until)}</b>
      <div className="small">The homeowner can still change their mind. It can move to finance from {dayLabel(nextDay(until), { weekday: "long", day: "numeric", month: "long" })}; until then it can have its site check or be cancelled.</div>
    </div>
  ) : <span className="chip coral" title="Site check or cancel only until then">{coolingLabel(until)}</span>;
}
function nextDay(d: string) {
  const x = new Date(`${d.slice(0, 10)}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10);
}
