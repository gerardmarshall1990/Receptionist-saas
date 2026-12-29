"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { nzd, PRODUCTS, productLabel, signedNzd, siteNumbers, type SiteNumbers } from "@/lib/finance";
import type { MapPoint } from "@/lib/points";
import type { Settings } from "@/lib/types";
import { FLAG_COLOUR, knockSettings, statusLine } from "@/lib/knock";
import { statusColour } from "./colours";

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

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** "Knocked · Aroha · 14 Jan 4:12pm · Not now · 12 m from house ✓" / "Not visited yet", the distance in its flag colour */
export function VisitLine({ p, name, settings }: { p: MapPoint; name(id: string | null): string; settings: Settings }) {
  const l = statusLine(p.visit, name, knockSettings(settings));
  return (
    <div style={{ display: "flex", gap: 7, alignItems: "baseline", fontSize: 12, lineHeight: 1.35, fontWeight: 600, color: l.flag ? "var(--ink)" : "var(--ink-2)" }}>
      <span className="dot" style={{ background: statusColour(p.status), transform: "translateY(1px)" }} />
      <span>{l.lead}{l.dist && <> · <span style={{ color: FLAG_COLOUR[l.flag!].fg, fontWeight: 800, whiteSpace: "nowrap" }}>{l.dist}</span></>}</span>
    </div>
  );
}

export default function HoverCard({ p, x, y, address, settings, score, name }: { p: MapPoint; x: number; y: number; address?: string; settings: Settings; score?: number; name?(id: string | null): string }) {
  const n = siteNumbers({
    fits_3bed: p.fits3, fits_2bed: p.fits2, crane_needed_3bed: p.crane3, crane_needed_2bed: p.crane2,
    rent_3bed_median: p.rent3, rent_2bed_median: p.rent2, ipa: p.ipa, watercare_services: p.services,
  }, settings);
  // beside the pointer; flipped to the other side of it near the right or bottom edge, never off screen
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 344, h: 230 });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r && (Math.round(r.width) !== size.w || Math.round(r.height) !== size.h)) setSize({ w: Math.round(r.width), h: Math.round(r.height) });
  });
  const vw = typeof window !== "undefined" ? document.documentElement.clientWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const M = 8;
  const left = clamp(x + 16 + size.w > vw - M ? x - 16 - size.w : x + 16, M, vw - M - size.w);
  const top = clamp(y + 12 + size.h > vh - M ? y - 12 - size.h : y + 12, M, vh - M - size.h);
  return (
    <div ref={ref} style={{ position: "fixed", left, top, width: 344, maxWidth: `calc(100vw - ${2 * M}px)`, zIndex: 1000, pointerEvents: "none", background: "var(--white)", borderRadius: 14,
      boxShadow: "0 10px 30px rgba(20,35,28,0.2)", padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
        <div style={{ fontWeight: 800, fontSize: 15, lineHeight: 1.25 }}>{address?.replace(/,? Auckland \d{4}$/, "") ?? "…"}</div>
        <span className={`chip ${p.tier === 1 ? "t1" : "t2"}`}>Tier {p.tier}</span>
      </div>
      <div style={{ fontSize: 12, color: "var(--ink-2)", marginTop: -4 }}>
        {p.suburb} · {p.m2.toLocaleString()} m²{(p.crane3 || p.crane2) && " · crane needed"}{p.dnk && " · do not knock"}
      </div>
      <VisitLine p={p} name={name ?? (() => "Closer")} settings={settings} />
      <ProductCards n={n} settings={settings} />
      <div className="spread small">
        <span className="muted">Per week · {settings.rate}% over {settings.term_years} yrs</span>
        {score != null && <span><span className="muted">Deal score </span><b className="num">{score}/100</b></span>}
      </div>
    </div>
  );
}
