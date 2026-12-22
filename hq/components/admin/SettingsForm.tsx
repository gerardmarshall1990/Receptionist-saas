"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { allInCost, nzd, paidDownAt, weeklyRepayment } from "@/lib/finance";
import type { Settings } from "@/lib/types";

const FIELDS: { k: keyof Settings; label: string; hint?: string; type?: string; step?: string }[] = [
  { k: "rate", label: "Interest rate (% a year)", step: "0.01" },
  { k: "term_years", label: "Loan term (years)" },
  { k: "price_3bed", label: "Supplier price · 3-bed 70 m² ($)" },
  { k: "site_costs_3bed", label: "Site costs · 3-bed ($)", hint: "Foundations, services, consent-exempt works" },
  { k: "price_2bed", label: "Supplier price · 2-bed 55 m² ($)" },
  { k: "site_costs_2bed", label: "Site costs · 2-bed ($)" },
  { k: "crane_cost", label: "Crane cost ($)", hint: "Added where the access is too narrow for a truck" },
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
    const patch = Object.fromEntries(FIELDS.map(({ k, type }) => [k, type === "text" ? String(s[k] ?? "") : Number(s[k])]));
    const { error } = await sb.from("settings").update(patch).eq("id", 1);
    if (error) return setMsg(error.message);
    setMsg("Saved. Every page now uses these numbers."); router.refresh();
  }

  return (
    <main className="main" style={{ maxWidth: 900 }}>
      <div className="pagehead"><h1>Settings</h1></div>
      <form onSubmit={save} className="grid" style={{ gridTemplateColumns: "1fr 1fr", alignItems: "start" }}>
        <div className="card pad grid">
          {FIELDS.map(({ k, label, hint, type, step }) => (
            <label key={k} className="field">{label}
              <input type={type ?? "number"} step={step ?? "any"} value={String(s[k] ?? "")} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
              {hint && <span className="muted" style={{ fontWeight: 400 }}>{hint}</span>}
            </label>))}
          <button className="btn primary">Save settings</button>
          {msg && <p className={msg.startsWith("Saved") ? "muted" : "err"}>{msg}</p>}
        </div>
        <div className="card pad">
          <h3 style={{ marginBottom: 8 }}>Preview (no crane)</h3>
          <table className="data">
            <thead><tr><th></th><th>All-in</th><th>Weekly repayment</th><th>Paid down at 10 yrs</th></tr></thead>
            <tbody>{preview.map((r) => <tr key={r.p}><td><b>{r.p === "3bed" ? "3-bed" : "2-bed"}</b></td><td className="num">{nzd(r.P)}</td><td className="num">{nzd(r.pmt, 2)}</td><td className="num">{nzd(r.p10)}</td></tr>)}</tbody>
          </table>
          <p className="small muted">All-in cost = supplier price + site costs (+ crane cost where the site needs one). It does not include council
            development contributions, which the council may still charge on a consent-exempt granny flat (check with Auckland Council). Add an
            allowance to site costs if you want offers to carry it.</p>
        </div>
      </form>
    </main>
  );
}
