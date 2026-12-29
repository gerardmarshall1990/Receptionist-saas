"use client";
/** Settings → Commission and fees: bonus tiers ("from the 5th funded deal in a month, $300 more on that deal"). */
import { closerCommission, cleanTiers, money, type BonusTier } from "@/lib/commissions";

export default function BonusTiersEditor({ value, onChange, rate }: { value: unknown; onChange: (v: BonusTier[]) => void; rate: number | null }) {
  const tiers: { min_funded_in_month: number | string; bonus_per_deal: number | string }[] = Array.isArray(value) ? value : [];
  const set = (i: number, k: "min_funded_in_month" | "bonus_per_deal", v: string) =>
    onChange(tiers.map((t, j) => (j === i ? { ...t, [k]: v === "" ? "" : Number(v) } : t)) as BonusTier[]);
  const clean = cleanTiers(tiers);
  return (
    <div className="field" style={{ display: "grid", gap: 6, fontSize: 12, fontWeight: 700, color: "var(--ink-2)" }}>
      Bonus tiers
      <span className="muted" style={{ fontWeight: 400 }}>A closer&apos;s funded deals are counted per NZ month, the new deal included; the highest tier reached adds its bonus to that deal. Earlier deals that month keep their amount. No tiers = no bonus.</span>
      {tiers.map((t, i) => (
        <div key={i} className="row" style={{ gap: 6, flexWrap: "nowrap", fontWeight: 400 }}>
          <span style={{ whiteSpace: "nowrap" }}>From deal</span>
          <input type="number" min={1} step={1} value={String(t.min_funded_in_month ?? "")} onChange={(e) => set(i, "min_funded_in_month", e.target.value)} style={{ width: 58, flex: "none" }} aria-label={`Tier ${i + 1}: from this many funded deals in a month`} />
          <span style={{ whiteSpace: "nowrap" }}>+ $</span>
          <input type="number" min={0} step="any" value={String(t.bonus_per_deal ?? "")} onChange={(e) => set(i, "bonus_per_deal", e.target.value)} style={{ width: 84, flex: "none" }} aria-label={`Tier ${i + 1}: bonus per deal ($)`} />
          <button type="button" className="linkbtn" aria-label={`Remove tier ${i + 1}`} onClick={() => onChange(tiers.filter((_, j) => j !== i) as BonusTier[])}>Remove</button>
        </div>))}
      {tiers.length > 0 && <span className="muted" style={{ fontWeight: 400 }}>Each row: from the closer&apos;s n-th funded deal in a NZ month, add this bonus to that deal.</span>}
      <div><button type="button" className="btn sm" onClick={() => onChange([...tiers, { min_funded_in_month: "", bonus_per_deal: "" }] as unknown as BonusTier[])}>Add a tier</button></div>
      {clean.length > 0 && (
        <span className="muted" style={{ fontWeight: 400 }}>
          Example{rate == null ? " (default commission not set: bonus only)" : ""}: {[1, ...clean.map((t) => t.min_funded_in_month)].filter((n, i, a) => a.indexOf(n) === i).map((n) => {
            const c = closerCommission({ profileRate: null, defaultCommission: rate, tiers: clean, month: "2027-01-01", n });
            return `deal ${n} → ${rate == null ? `+${money(c.bonus)}` : money(c.amount)}`;
          }).join(" · ")}
        </span>)}
      {tiers.length !== clean.length && <span className="err" style={{ fontWeight: 400 }}>Rows without a whole number of deals (1 or more) and a bonus ($0 or more) won&apos;t be saved.</span>}
    </div>
  );
}
