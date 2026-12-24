"use client";
import { nzd, signedNzd, siteNumbers } from "@/lib/finance";
import type { MapPoint } from "@/lib/points";
import type { Settings } from "@/lib/types";

export default function HoverCard({ p, x, y, address, settings }: { p: MapPoint; x: number; y: number; address?: string; settings: Settings }) {
  const n = siteNumbers({
    fits_3bed: p.fits3, fits_2bed: p.fits2, crane_needed_3bed: p.crane3, crane_needed_2bed: p.crane2,
    rent_3bed_median: p.rent3, rent_2bed_median: p.rent2, ipa: p.ipa,
  }, settings);
  const left = Math.min(x + 16, (typeof window !== "undefined" ? window.innerWidth : 1200) - 300);
  const top = Math.min(y + 12, (typeof window !== "undefined" ? window.innerHeight : 800) - 220);
  return (
    <div className="card" style={{ position: "fixed", left, top, width: 280, zIndex: 1000, padding: 12, pointerEvents: "none" }}>
      <div style={{ fontWeight: 700, lineHeight: 1.25 }}>{address ?? "…"}</div>
      <div className="row small muted" style={{ margin: "4px 0 8px", flexWrap: "wrap", gap: 6 }}>
        <span>{p.suburb}</span><span>·</span><span>{p.m2.toLocaleString()} m²</span>
        <span className={`chip ${p.tier === 1 ? "t1" : "t2"}`}>Tier {p.tier}</span>
        {(p.crane3 || p.crane2) && <span className="chip coral">Crane</span>}
      </div>
      <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
        <thead><tr className="muted" style={{ textAlign: "right" }}><th style={{ textAlign: "left" }}></th><th>Rent</th><th>Repay</th><th>Surplus</th></tr></thead>
        <tbody>
          {(["3bed", "2bed"] as const).map((k) => {
            const v = n[k];
            return (
              <tr key={k} className={n.best === k ? "best" : ""} style={{ textAlign: "right", opacity: v.fits ? 1 : 0.45 }}>
                <td style={{ textAlign: "left", fontWeight: 700, padding: "3px 4px" }}>{k === "3bed" ? "3-bed" : "2-bed"}{!v.fits && " ✕"}</td>
                <td className="num">{nzd(v.rent)}</td>
                <td className="num">{nzd(v.repayment)}</td>
                <td className="num" style={{ fontWeight: 800, color: (v.surplus ?? 0) >= 0 ? "var(--green)" : "var(--coral-dark)" }}>{signedNzd(v.surplus)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="small muted" style={{ marginTop: 6 }}>Per week · {settings.rate}% over {settings.term_years} yrs</div>
    </div>
  );
}
