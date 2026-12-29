"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { nzd, productLabel, siteNumbers, type Product } from "@/lib/finance";
import { DEAL_STAGES, DEAL_STAGE_LABEL, SOURCE_LABEL, type Profile, type Settings } from "@/lib/types";
import CoolingOff, { coolingActive } from "./CoolingOff";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function DealEditor({ deal: initial, site, lead, closers, settings }: { deal: any; site: any; lead: any; closers: Profile[]; settings: Settings }) {
  const sb = supabaseBrowser();
  const [d, setD] = useState(initial);
  const [msg, setMsg] = useState("");
  const n = site ? siteNumbers(site, settings) : null;
  const suggested = n ? Math.round(n[d.product as Product].allIn) : null;

  async function save(p: Record<string, unknown>) {
    setMsg("");
    const { data, error } = await sb.from("deals").update(p).eq("id", d.id).select().single();
    if (error) return setMsg(error.message);
    setD(data); setMsg("Saved ✓");
  }
  const num = (k: string) => (e: React.FocusEvent<HTMLInputElement>) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== d[k]) save({ [k]: v }); };
  const txt = (k: string) => (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => { const v = e.target.value.trim() || null; if (v !== d[k]) save({ [k]: v }); };
  const date = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-NZ") : "—");

  return (
    <main className="main" style={{ maxWidth: 980 }}>
      <div className="pagehead">
        <div>
          <a href="/deals" className="small">← Deals</a>
          <h1>{site?.address ?? "Deal"}</h1>
          <div className="muted">{site?.suburb} · {productLabel(d.product === "2bed" ? "2bed" : "3bed", settings)}{lead && <> · {lead.name} {lead.phone} ({SOURCE_LABEL[lead.source]})</>}</div>
        </div>
        {msg && <span className={msg.startsWith("Saved") ? "muted" : "err"}>{msg}</span>}
      </div>

      <CoolingOff deal={d} long />
      <div className="card pad" style={{ marginBottom: 14 }}>
        <h3 style={{ marginBottom: 10 }}>Stage</h3>
        <div className="row" style={{ flexWrap: "wrap" }}>
          {DEAL_STAGES.map((s) => (
            <button key={s} className={`btn ${d.stage === s ? (s === "cancelled" ? "" : "primary") : ""}`} style={d.stage === s && s === "cancelled" ? { background: "var(--ink)", color: "#fff" } : undefined}
              disabled={coolingActive(d) && s !== "signed" && s !== "cancelled"} title={coolingActive(d) && s !== "signed" && s !== "cancelled" ? "Cooling-off: can only be cancelled until it ends" : undefined}
              onClick={() => save({ stage: s })}>
              {DEAL_STAGE_LABEL[s]}<span className="small" style={{ opacity: 0.7 }}>{date(d[`${s}_at`])}</span>
            </button>))}
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <div className="card pad grid">
          <h3>Deal</h3>
          <label className="field">Product<select value={d.product} onChange={(e) => save({ product: e.target.value })}><option value="3bed">{productLabel("3bed", settings)}</option><option value="2bed">{productLabel("2bed", settings)}</option></select></label>
          <label className="field">Supplier<input defaultValue={d.supplier ?? ""} onBlur={txt("supplier")} /></label>
          <label className="field">Lender<input defaultValue={d.lender ?? ""} onBlur={txt("lender")} /></label>
          <label className="field">All-in cost ($)<input type="number" defaultValue={d.all_in_cost ?? ""} key={d.all_in_cost} onBlur={num("all_in_cost")} /></label>
          {suggested != null && Number(d.all_in_cost) !== suggested && <button className="btn sm" onClick={() => save({ all_in_cost: suggested })}>Use current all-in for this site: {nzd(suggested)}</button>}
          <label className="field">Notes<textarea rows={3} defaultValue={d.notes ?? ""} onBlur={txt("notes")} /></label>
        </div>
        <div className="card pad grid">
          <h3>Money</h3>
          <label className="field">Closer<select value={d.closer_id ?? ""} onChange={(e) => save({ closer_id: e.target.value || null })}><option value="">—</option>{closers.map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}</select></label>
          <label className="field">Our fee ($)<input type="number" defaultValue={d.our_fee ?? ""} key={"f" + d.our_fee} onBlur={num("our_fee")} /></label>
          {d.our_fee == null && settings.our_fee > 0 && <button className="btn sm" onClick={() => save({ our_fee: settings.our_fee })}>Use default fee {nzd(settings.our_fee)}</button>}
          <label className="row"><input type="checkbox" checked={d.fee_paid} onChange={(e) => save({ fee_paid: e.target.checked, fee_paid_at: e.target.checked ? d.fee_paid_at : null })} /> Fee received {d.fee_paid_at && <span className="small muted">{date(d.fee_paid_at)}</span>}</label>
          <label className="field">Closer commission ($)<input type="number" defaultValue={d.closer_commission ?? ""} key={"c" + d.closer_commission} onBlur={num("closer_commission")} /></label>
          <label className="row"><input type="checkbox" checked={d.commission_paid} onChange={(e) => save({ commission_paid: e.target.checked, commission_paid_at: e.target.checked ? d.commission_paid_at : null })} /> Commission paid {d.commission_paid_at && <span className="small muted">{date(d.commission_paid_at)}</span>}</label>
        </div>
      </div>
    </main>
  );
}
