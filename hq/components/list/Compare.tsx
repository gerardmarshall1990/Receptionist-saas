"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { monthly, nzd, productLabel, signedNzd, siteNumbers, type Product, type ProductNumbers } from "@/lib/finance";
import { dealScore } from "@/lib/score";
import { planSvg, type SitePlan } from "@/lib/plan";
import type { Settings, SiteRow } from "@/lib/types";
import { shortRentSource } from "@/lib/templates/common";

interface Col { site: SiteRow; plan: SitePlan | null; k: Product | null; v: ProductNumbers | null; score: number; parts: Record<string, number> }

/** Two or three sites side by side: plan, costs, rent, what's left, deal score. Opens over the map or list. */
export default function Compare({ ids, settings, onClose, onOpen }: { ids: string[]; settings: Settings; onClose(): void; onOpen(id: string): void }) {
  const sb = supabaseBrowser();
  const [cols, setCols] = useState<Col[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    (async () => {
      const [s, p] = await Promise.all([
        sb.from("sites").select("*").in("site_id", ids),
        sb.from("site_plans").select("site_id,plan").in("site_id", ids),
      ]);
      if (s.error) return setErr(s.error.message);
      const plans = new Map(((p.data ?? []) as { site_id: string; plan: SitePlan }[]).map((x) => [x.site_id, x.plan]));
      const rows = new Map(((s.data ?? []) as SiteRow[]).map((r) => [r.site_id, r]));
      setCols(ids.map((id) => rows.get(id)).filter((r): r is SiteRow => !!r).map((site) => {
        const n = siteNumbers(site, settings);
        const d = dealScore(site, settings, n);
        const k: Product | null = n.best ?? (site.fits_3bed ? "3bed" : site.fits_2bed ? "2bed" : null);
        return { site, plan: plans.get(site.site_id) ?? null, k, v: k ? n[k] : null, score: d.score, parts: d.parts };
      }));
    })();
  }, [sb, ids, settings]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);

  const money = (f: (c: Col) => number | null | undefined, signed = false) => (c: Col) => (c.v ? (signed ? signedNzd(f(c) == null ? null : Math.round(f(c) as number)) : nzd(f(c))) : "—");
  const lines: [string, (c: Col) => React.ReactNode, boolean?][] = [
    ["Best option", (c) => (c.k ? `${productLabel(c.k, settings)}${c.site && !c.v?.fits ? " (doesn't fit)" : ""}` : "Nothing fits")],
    ["Tier", (c) => <span className={`chip ${c.site.tier === "tier1" ? "t1" : "t2"}`}>{c.site.tier === "tier1" ? "Tier 1" : "Tier 2"}</span>],
    ["Site m²", (c) => Math.round(c.site.site_m2).toLocaleString()],
    ["Deal score", (c) => <span title={Object.entries(c.parts).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(" · ")}><b>{c.score}</b>/100</span>, true],
    ["Granny flat", money((c) => c.v?.costs.unit)],
    ["Site works", money((c) => (c.v ? c.v.costs.site + c.v.costs.crane : null))],
    ["Crane", (c) => (c.v?.crane ? `Yes (${nzd(c.v.costs.crane)} in site works)` : "No")],
    ["PIM", money((c) => c.v?.costs.pim)],
    ["Council contributions", money((c) => c.v?.costs.dc)],
    ["Watercare charge", (c) => (c.v ? <>{nzd(c.v.costs.igc)}{c.v.costs.singleService && <span className="small muted"> single service</span>}</> : "—")],
    ["All-in cost", money((c) => c.v?.allIn), true],
    ["Rent $/wk", money((c) => c.v?.rent)],
    ["Repayment $/wk", money((c) => c.v?.repayment)],
    ["Left after repayments", (c) => (c.v?.surplus == null ? "—" : <>{signedNzd(Math.round(c.v.surplus))}/wk <span className="small muted">{signedNzd(monthly(c.v.surplus))}/mo</span></>)],
    ["Typical running costs", (c) => (c.v?.running == null ? "—" : <>{nzd(c.v.running.total)}/wk <span className="small muted">{nzd(monthly(c.v.running.total))}/mo</span></>)],
    ["Left after running costs", (c) => (c.v?.net == null ? "—" : <>{signedNzd(Math.round(c.v.net))}/wk <span className="small muted">{signedNzd(monthly(c.v.net))}/mo</span></>), true],
    ["Priority area", (c) => (c.site.ipa ? `Yes${c.site.ipa_area ? ` (${c.site.ipa_area})` : ""}` : "No")],
    ["Rent source", (c) => {
      const r = shortRentSource(c.k === "2bed" ? c.site.rent_2bed_source : c.site.rent_3bed_source, c.site.sa2);
      return r ? <span title={r.full} style={{ textDecoration: "underline dotted", textUnderlineOffset: 3, cursor: "help" }}>{r.short}</span> : "—";
    }],
  ];
  return (
    <div role="dialog" aria-modal="true" aria-label="Compare sites" onClick={onClose}
      className="compare-wrap" style={{ position: "fixed", inset: 0, background: "rgba(20,35,28,.45)", zIndex: 2000, display: "grid", placeItems: "center" }}>
      <div className="card compare-card" onClick={(e) => e.stopPropagation()} style={{ width: "min(1100px, 100%)", overflow: "auto", boxShadow: "var(--shadow)" }}>
        <div className="spread" style={{ marginBottom: 12 }}>
          <h2>Compare sites</h2>
          <button className="btn ghost sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {err && <p className="err">{err}</p>}
        {!cols && !err && <div className="empty">Loading…</div>}
        {cols && (
          <table className="data" style={{ fontSize: 13, tableLayout: "fixed", minWidth: 190 + cols.length * 180 }}>
            <thead>
              <tr>
                <th style={{ width: 190, cursor: "default" }} />
                {cols.map((c) => (
                  <th key={c.site.site_id} style={{ cursor: "default", whiteSpace: "normal", verticalAlign: "top" }}>
                    <button className="btn ghost sm" style={{ padding: 0, minHeight: 0, fontWeight: 800, fontSize: 14, color: "var(--green)", textAlign: "left" }}
                      onClick={() => { onOpen(c.site.site_id); onClose(); }}>{c.site.address.replace(/,? Auckland \d{4}$/, "")}</button>
                    <div className="muted" style={{ fontWeight: 400 }}>{c.site.suburb}</div>
                    <div style={{ marginTop: 8, background: "#EEF5F0", borderRadius: 10, overflow: "hidden", padding: 4 }}
                      dangerouslySetInnerHTML={{ __html: planSvg(c.plan, { width: 300, height: 180, compact: true, product: c.k ?? "both" }).replace(/width="300" height="180"/, 'width="100%" style="display:block;border-radius:6px"') }} />
                  </th>))}
              </tr>
            </thead>
            <tbody>
              {lines.map(([label, f, strong]) => (
                <tr key={label}>
                  <td className="muted" style={{ fontWeight: strong ? 700 : 400 }}>{label}</td>
                  {cols.map((c) => <td key={c.site.site_id} className="num" style={{ fontWeight: strong ? 800 : 400 }}>{f(c)}</td>)}
                </tr>))}
            </tbody>
          </table>)}
        <p className="small muted" style={{ margin: "12px 0 0" }}>Figures for each site&apos;s best option at {settings.rate}% over {settings.term_years} years. Your lender and adviser confirm the final figures.</p>
      </div>
    </div>
  );
}
