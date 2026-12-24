"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { allInCost, costBreakdown, nzd, paidDownAt, productLabel, weeklyRepayment } from "@/lib/finance";
import type { Settings } from "@/lib/types";

const FIELDS: { k: keyof Settings; label: string; hint?: string; type?: string; step?: string; optional?: boolean; group?: string }[] = [
  { k: "rate", label: "Interest rate (% a year)", step: "0.01" },
  { k: "term_years", label: "Loan term (years)" },
  { k: "gfa_3bed", label: "3-bed gross floor area (m², outside the walls)" },
  { k: "gfa_2bed", label: "2-bed gross floor area (m², outside the walls)" },
  { k: "price_3bed", label: "Supplier price · 3-bed ($)" },
  { k: "site_costs_3bed", label: "Site costs · 3-bed ($)", hint: "Foundations, services, consent-exempt works" },
  { k: "price_2bed", label: "Supplier price · 2-bed ($)" },
  { k: "site_costs_2bed", label: "Site costs · 2-bed ($)" },
  { k: "crane_cost", label: "Crane cost ($)", hint: "Added where the access is too narrow for a truck" },
  { k: "dc_per_hue_normal", label: "Council DC per HUE · normal areas ($)", group: "Council development contribution = DC per HUE × HUE factor", hint: "Contributions Policy 2025" },
  { k: "dc_per_hue_ipa", label: "Council DC per HUE · Investment Priority Areas ($)" },
  { k: "small_unit_max_m2", label: "Small unit up to (m²)", hint: "At or under this floor area: small HUE factor and small Watercare charge" },
  { k: "hue_factor_small", label: "HUE factor · small unit", step: "0.01" },
  { k: "hue_factor_large", label: "HUE factor · larger unit", step: "0.01" },
  { k: "igc_small", label: "Watercare IGC · small unit ($)", optional: true, group: "Watercare Infrastructure Growth Charge", hint: "Leave blank until Watercare confirms it: blank = not counted yet, and offers say so" },
  { k: "igc_large", label: "Watercare IGC · larger unit ($)", optional: true },
  { k: "our_fee", label: "Default fee per deal ($)" },
  { k: "contact_phone", label: "Contact phone (on offers and mailers)", type: "text" },
  { k: "website", label: "Website (on offers and mailers)", type: "text" },
  { k: "overdue_hours", label: "Lead overdue after (hours)" },
  { k: "closer_route_size", label: "Closer route size (sites a day)" },
];

export default function SettingsForm({ initial }: { initial: Settings }) {
  const sb = supabaseBrowser();
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [msg, setMsg] = useState("");
  const preview = useMemo(() => (["3bed", "2bed"] as const).map((p) => {
    const P = allInCost(p, false, s);
    return { p, P, pmt: weeklyRepayment(P, Number(s.rate), Number(s.term_years)), p10: paidDownAt(P, Number(s.rate), Number(s.term_years), 10) };
  }), [s]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const patch = Object.fromEntries(FIELDS.map(({ k, type, optional }) => [k, type === "text" ? String(s[k] ?? "") : optional && (s[k] == null || String(s[k]).trim() === "") ? null : Number(s[k])]));
    const { error } = await sb.from("settings").update(patch).eq("id", 1);
    if (error) return setMsg(error.message);
    setMsg("Saved. Every page now uses these numbers."); router.refresh();
  }

  return (
    <main className="main" style={{ maxWidth: 900 }}>
      <div className="pagehead"><div><div className="eyebrow">Every price, rate and size the app uses</div><h1>Settings</h1></div></div>
      <form onSubmit={save} className="grid" style={{ gridTemplateColumns: "1fr 1fr", alignItems: "start" }}>
        <div className="card pad grid">
          {FIELDS.map(({ k, label, hint, type, step, group }) => (
            <label key={k} className="field">{group && <b style={{ display: "block", marginTop: 8, color: "var(--green)" }}>{group}</b>}{label}
              <input type={type ?? "number"} step={step ?? "any"} value={String(s[k] ?? "")} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
              {hint && <span className="muted" style={{ fontWeight: 400 }}>{hint}</span>}
            </label>))}
          <button className="btn primary">Save settings</button>
          {msg && <p className={msg.startsWith("Saved") ? "muted" : "err"}>{msg}</p>}
        </div>
        <div className="card pad">
          <h3 style={{ marginBottom: 8 }}>Preview (no crane)</h3>
          <table className="data">
            <thead><tr><th></th><th>All-in (normal area)</th><th>Weekly repayment</th><th>Paid down at 10 yrs</th></tr></thead>
            <tbody>{preview.map((r) => <tr key={r.p}><td><b>{productLabel(r.p, s)}</b></td><td className="num">{nzd(r.P)}</td><td className="num">{nzd(r.pmt, 2)}</td><td className="num">{nzd(r.p10)}</td></tr>)}</tbody>
          </table>
          <p className="small muted">All-in cost = supplier price + site costs (+ crane where needed) + council development contribution
            (DC per HUE for the site&apos;s area × HUE factor) + Watercare Infrastructure Growth Charge.</p>
          <table className="data">
            <thead><tr><th></th><th>Council DC normal</th><th>Council DC priority area</th><th>Watercare IGC</th></tr></thead>
            <tbody>{(["3bed", "2bed"] as const).map((p) => { const a = costBreakdown(p, false, s, false), b = costBreakdown(p, false, s, true); return (
              <tr key={p}><td><b>{productLabel(p, s)}</b><div className="small muted">{a.small ? "small unit" : "larger unit"}, HUE {a.hueFactor}</div></td>
                <td className="num">{nzd(a.dc)}</td><td className="num">{nzd(b.dc)}</td><td className="num">{a.igc == null ? <span className="muted">not counted yet</span> : nzd(a.igc)}</td></tr>); })}</tbody>
          </table>
        </div>
      </form>
    </main>
  );
}
