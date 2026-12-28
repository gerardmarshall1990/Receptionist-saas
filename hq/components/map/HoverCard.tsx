"use client";
import { nzd, PRODUCTS, productLabel, signedNzd, siteNumbers, type SiteNumbers } from "@/lib/finance";
import type { MapPoint } from "@/lib/points";
import type { Settings } from "@/lib/types";

/** The two product mini cards (rent, loan repayment, surplus a week); the best one tinted coral. */
export function ProductCards({ n, settings }: { n: SiteNumbers; settings: Settings }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
      {PRODUCTS.map((k) => {
        const v = n[k];
        return (
          <div key={k} className={`prod ${n.best === k ? "best" : ""} ${v.fits ? "" : "nofit"}`}>
            <div className="t">{productLabel(k, settings)}{n.best === k && " · best"}</div>
            {v.fits ? <>
              <div className="r">Rent {nzd(v.rent)} · Loan {nzd(v.repayment)}</div>
              <div className="v num">{v.surplus == null ? "—" : `${signedNzd(v.surplus)}/wk`}</div>
            </> : <div className="r">Doesn&apos;t fit</div>}
          </div>
        );
      })}
    </div>
  );
}

export default function HoverCard({ p, x, y, address, settings, score }: { p: MapPoint; x: number; y: number; address?: string; settings: Settings; score?: number }) {
  const n = siteNumbers({
    fits_3bed: p.fits3, fits_2bed: p.fits2, crane_needed_3bed: p.crane3, crane_needed_2bed: p.crane2,
    rent_3bed_median: p.rent3, rent_2bed_median: p.rent2, ipa: p.ipa, watercare_services: p.services,
  }, settings);
  const left = Math.min(x + 16, (typeof window !== "undefined" ? window.innerWidth : 1200) - 354);
  const top = Math.min(y + 12, (typeof window !== "undefined" ? window.innerHeight : 800) - 200);
  return (
    <div style={{ position: "fixed", left, top, width: 344, zIndex: 1000, pointerEvents: "none", background: "var(--white)", borderRadius: 14,
      boxShadow: "0 10px 30px rgba(20,35,28,0.2)", padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
        <div style={{ fontWeight: 800, fontSize: 15, lineHeight: 1.25 }}>{address?.replace(/,? Auckland \d{4}$/, "") ?? "…"}</div>
        <span className={`chip ${p.tier === 1 ? "t1" : "t2"}`}>Tier {p.tier}</span>
      </div>
      <div style={{ fontSize: 12, color: "var(--ink-2)", marginTop: -4 }}>
        {p.suburb} · {p.m2.toLocaleString()} m²{(p.crane3 || p.crane2) && " · crane needed"}{p.dnk && " · do not knock"}
      </div>
      <ProductCards n={n} settings={settings} />
      <div className="spread small">
        <span className="muted">Per week · {settings.rate}% over {settings.term_years} yrs</span>
        {score != null && <span><span className="muted">Deal score </span><b className="num">{score}/100</b></span>}
      </div>
    </div>
  );
}
