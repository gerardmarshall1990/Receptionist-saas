import QRCode from "qrcode";
import { siteNumbers, type SiteNumbers } from "../finance";
import type { SitePlan } from "../plan";
import type { Settings } from "../types";

export interface OfferSite {
  site_id: string; address: string; suburb: string; site_m2: number; sa2: string | null; tier?: string;
  ipa?: boolean | null; ipa_area?: string | null;
  fits_3bed: boolean; fits_2bed: boolean; crane_needed_3bed: boolean | null; crane_needed_2bed: boolean | null;
  rent_3bed_median: number | null; rent_2bed_median: number | null; rent_3bed_source: string | null; rent_2bed_source: string | null;
  footprint_3bed?: string | null; footprint_2bed?: string | null; lat?: number; lon?: number;
  plan?: SitePlan | null;
}

export const DISCLAIMER = "Indicative estimates, subject to lender approval and site check.";

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const shortAddress = (a: string) => a.replace(/ Auckland \d{4}$/, "");

export function siteUrl(siteId: string): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}/o/${encodeURIComponent(siteId)}`;
}

export async function qrSvg(text: string, size = 120): Promise<string> {
  const svg = await QRCode.toString(text, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#14231C", light: "#FFFFFF00" } });
  return svg.replace("<svg ", `<svg width="${size}" height="${size}" `);
}

/** "Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)" from the rents stage's source string. */
export function rentPeriod(source: string | null | undefined): string | null {
  const m = source?.match(/(Q\d \d{4}(?: \([^)]*\))?(?: to Q\d \d{4}(?: \([^)]*\))?)?)/);
  return m ? m[1] : null;
}
export function sa2Name(sa2: string | null | undefined): string {
  return (sa2 ?? "").replace(/^\d+\s+/, "") || "this area";
}
export function rentSourceLine(s: OfferSite, product: "3bed" | "2bed"): string {
  const src = product === "3bed" ? s.rent_3bed_source : s.rent_2bed_source;
  if (!src || src.startsWith("unavailable")) return `No reliable ${product === "3bed" ? "3" : "2"}-bedroom rent figure for ${sa2Name(s.sa2)}.`;
  const beds = product === "3bed" ? "3" : "2";
  const near = /SA2s within/.test(src) ? `${sa2Name(s.sa2)} and neighbouring areas` : sa2Name(s.sa2);
  const period = rentPeriod(src);
  return `Median weekly rent, ${beds}-bedroom houses, ${near} (SA2): Tenancy Services bond data${period ? `, ${period}` : ""}.`;
}

export function numbersFor(s: OfferSite, settings: Settings): SiteNumbers {
  return siteNumbers(s, settings);
}

export const FONT_LINK = `<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=block" rel="stylesheet">`;

export const BASE_CSS = `
:root{--green:#1F4D3A;--coral:#F2694B;--coral-dark:#B8432A;--ivory:#F7F4EE;--ink:#14231C;--ink2:#4A5A52;--ink3:#7D8A83;--line:#E2DDD2}
*{box-sizing:border-box;margin:0;padding:0}
html,body{font-family:"Plus Jakarta Sans",Arial,sans-serif;color:var(--ink);-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{position:relative;overflow:hidden;page-break-after:always;break-after:page;background:var(--ivory)}
.page:last-child{page-break-after:auto;break-after:auto}
.num{font-variant-numeric:tabular-nums}
.best-tag{display:inline-block;background:var(--coral);color:#fff;font-size:9pt;font-weight:800;letter-spacing:.06em;text-transform:uppercase;padding:2px 8px;border-radius:99px}
.disclaimer{font-size:7.5pt;color:var(--ink3)}
.logo{height:28px}
`;

export const LOGO_SVG = `<svg class="logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 48" height="28"><rect x="2" y="6" width="36" height="36" rx="9" fill="#1F4D3A"/><path d="M20 14v20M10 24h20" stroke="#F2694B" stroke-width="5" stroke-linecap="round"/><text x="48" y="31" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="21" font-weight="800" fill="#14231C">Plus One<tspan fill="#B8432A" font-weight="600"> Homes</tspan></text></svg>`;
export const LOGO_SVG_LIGHT = LOGO_SVG.replace('fill="#14231C">Plus One', 'fill="#FFFFFF">Plus One').replace('fill="#B8432A" font-weight="600"', 'fill="#F2694B" font-weight="600"');

export function htmlDoc(title: string, pageCss: string, body: string): string {
  return `<!doctype html><html lang="en-NZ"><head><meta charset="utf-8"><title>${esc(title)}</title>${FONT_LINK}<style>${BASE_CSS}${pageCss}</style></head><body>${body}</body></html>`;
}
