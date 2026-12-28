import QRCode from "qrcode";
import { flatRent, monthly, nzd, productLabel, signedNzd, siteNumbers, type CostBreakdown, type SiteNumbers } from "../finance";
import type { SitePlan } from "../plan";
import type { Settings } from "../types";

export interface OfferSite {
  site_id: string; address: string; suburb: string; site_m2: number; sa2: string | null; tier?: string;
  ipa?: boolean | null; ipa_area?: string | null;
  watercare_services?: string | null; assigned_closer?: string | null; closer_name?: string | null; bonds_3bed?: number | null; bonds_2bed?: number | null;
  fits_3bed: boolean; fits_2bed: boolean; crane_needed_3bed: boolean | null; crane_needed_2bed: boolean | null;
  rent_3bed_median: number | null; rent_2bed_median: number | null; rent_3bed_source: string | null; rent_2bed_source: string | null;
  rent_3bed_lq?: number | null; rent_3bed_uq?: number | null; rent_2bed_lq?: number | null; rent_2bed_uq?: number | null;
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

/** "12 Example Street, Glen Eden" from "12 Example Street Glen Eden Auckland 0600" and the suburb column. */
export function displayAddress(s: Pick<OfferSite, "address" | "suburb">): string {
  const a = shortAddress(s.address ?? "").trim();
  const sub = (s.suburb ?? "").trim();
  if (sub && a.toLowerCase().endsWith(" " + sub.toLowerCase())) return `${a.slice(0, a.length - sub.length).trim()}, ${a.slice(a.length - sub.length)}`;
  return a;
}
/** "12 Example Street" (no suburb). */
export function streetAddress(s: Pick<OfferSite, "address" | "suburb">): string {
  return displayAddress(s).split(", ")[0];
}
/** "Example Street" from the street address (drops the house number), for the street label on the plan. */
export function streetName(s: Pick<OfferSite, "address" | "suburb">): string {
  return streetAddress(s).replace(/^[\d\s/\-A-Za-z]*?\d+[A-Za-z]?\s+/, "").trim();
}
/** "December 2026", NZ time. */
export function monthYear(d = new Date()): string {
  return d.toLocaleDateString("en-NZ", { month: "long", year: "numeric", timeZone: "Pacific/Auckland" });
}
const MONTHS: Record<string, string> = { Jan: "Jan", Feb: "Feb", Mar: "Mar", Apr: "Apr", May: "May", Jun: "Jun", Jul: "Jul", Aug: "Aug", Sep: "Sep", Oct: "Oct", Nov: "Nov", Dec: "Dec" };
/** "Oct 2025 to Sep 2026" from "Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep)"; falls back to the raw period. */
export function rentPeriodShort(source: string | null | undefined): string | null {
  const p = rentPeriod(source);
  if (!p) return null;
  const m = p.match(/^Q\d (\d{4}) \((\w{3})-\w{3}\)(?: to Q\d (\d{4}) \(\w{3}-(\w{3})\))?$/);
  if (!m || !MONTHS[m[2]]) return p;
  return m[3] ? `${m[2]} ${m[1]} to ${m[4]} ${m[3]}` : `${m[2]} ${m[1]}`;
}
/** "Henderson North" or "Henderson North and neighbouring areas", as in rentSourceLine. */
export function rentArea(s: OfferSite, product: "3bed" | "2bed"): string {
  const src = product === "3bed" ? s.rent_3bed_source : s.rent_2bed_source;
  return src && /SA2s within/.test(src) ? `${sa2Name(s.sa2)} and neighbouring areas` : sa2Name(s.sa2);
}
const QUARTER_MONTHS: Record<string, [string, string]> = { Q1: ["Jan", "Mar"], Q2: ["Apr", "Jun"], Q3: ["Jul", "Sep"], Q4: ["Oct", "Dec"] };
/** "Oct 25–Sep 26" (or "Oct–Dec 25" for one quarter) from the rents stage's period. */
function periodCompact(period: string | null): string | null {
  if (!period) return null;
  const parts = [...period.matchAll(/(Q[1-4]) (\d{4})(?: \((\w{3})-(\w{3})\))?/g)].map((m) => {
    const [a, b] = m[3] && MONTHS[m[3]] && MONTHS[m[4]] ? [m[3], m[4]] : QUARTER_MONTHS[m[1]];
    return { from: a, to: b, yy: m[2].slice(2) };
  });
  if (!parts.length) return period;
  const first = parts[0], last = parts[parts.length - 1];
  return parts.length === 1 ? `${first.from}–${first.to} ${first.yy}` : `${first.from} ${first.yy}–${last.to} ${last.yy}`;
}
/**
 * The site panel's short rent source, with the raw string kept for a tooltip.
 *   "pooled: House 3-bed, Glen Eden Central, Q4 2025 (Oct-Dec) to Q3 2026 (Jul-Sep), pooled bond-weighted over 4 cells"
 *     -> "Glen Eden Central · 3-bed houses · Oct 25–Sep 26"
 *   "pooled: ALL 2-bed, 16 SA2s within 1500 m, …" (site in Glen Eden Central) -> "Glen Eden Central + nearby · 2-bed homes · Oct 25–Sep 26"
 *   "unavailable: fewer than 30 bonds for 3-bed (House/ALL) near SA2 157400 Maraetai …" -> "No rent figure · too few 3-bed bonds near Maraetai"
 * `sa2` is the site's SA2 ("123400 Glen Eden Central"), used to name the area when the source pooled nearby SA2s.
 */
export function shortRentSource(source: string | null | undefined, sa2?: string | null): { short: string; full: string } | null {
  const full = source?.trim();
  if (!full) return null;
  const un = full.match(/^unavailable\b/i);
  if (un) {
    const beds = full.match(/(\d)-bed/)?.[1];
    const near = full.match(/near SA2 \d+ (.+?)(?: even\b|;|$)/)?.[1]?.trim() || (sa2 ? sa2Name(sa2) : "");
    return { short: `No rent figure · too few ${beds ? `${beds}-bed ` : ""}bonds${near ? ` near ${near}` : ""}`, full };
  }
  const m = full.match(/^[\w ]+?:\s*(?:(House|ALL|Flat|Apartment|Unit)\s+)?(\d)-bed,\s*(.+?),\s*(Q[1-4] \d{4}.*?)(?:,\s*pooled\b.*)?$/i);
  if (!m) return { short: full.length > 60 ? `${full.slice(0, 57).trimEnd()}…` : full, full };
  const [, type, beds, where] = m;
  const radius = where.match(/^(\d+) SA2s within/);
  const name = sa2 ? sa2Name(sa2) : null;
  const area = radius ? (name ? `${name} + nearby` : `${radius[1]} nearby areas`) : where.trim();
  const kind = !type || /^all$/i.test(type) ? "homes" : `${type.toLowerCase()}s`;
  const period = periodCompact(rentPeriod(full));
  return { short: [area, `${beds}-bed ${kind}`, period].filter(Boolean).join(" · "), full };
}
/** Floor area (m²) of a product from Settings, via productLabel (no sizes hard-coded here). */
export function productArea(p: "3bed" | "2bed", settings: Settings): string {
  return productLabel(p, settings).match(/([\d.]+) m²/)?.[1] ?? "";
}
/** "6.0 × 10.8 m" from the site's footprint column ("6.0x10.8"), else measured from the placed footprint. */
export function footprintDims(s: OfferSite, p: "3bed" | "2bed"): string | null {
  const raw = p === "3bed" ? s.footprint_3bed : s.footprint_2bed;
  const m = raw?.match(/([\d.]+)\s*[x×]\s*([\d.]+)/);
  if (m) return `${Number(m[1]).toFixed(1)} × ${Number(m[2]).toFixed(1)} m`;
  const ring = p === "3bed" ? s.plan?.fp3 : s.plan?.fp2;
  if (ring && ring.length >= 3) {
    const d = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const [x, y] = [d(ring[0], ring[1]), d(ring[1], ring[2])].sort((a, b) => a - b);
    return `${x.toFixed(1)} × ${y.toFixed(1)} m`;
  }
  return null;
}
/** "a, b, and c" */
export function listJoin(items: string[]): string {
  if (items.length <= 1) return items.join("");
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/** keeps "3-bedroom", "2-bed" and similar on one line (escaped) */
export const nw = (t: string) => `<span class="nw">${esc(t)}</span>`;
/** "3-bedroom" / "2-bedroom" */
export const bedroom = (p: "3bed" | "2bed") => `${p === "3bed" ? "3" : "2"}-bedroom`;

/** "+$202/wk" and "+$880/mo": a weekly figure and its monthly equivalent (weekly x 52 / 12, nearest $10). */
export const weekMonth = (weekly: number | null | undefined, signed = false): { wk: string; mo: string } => {
  if (weekly == null || Number.isNaN(weekly)) return { wk: "—", mo: "—" };
  const f = signed ? signedNzd : nzd;
  return { wk: `${f(weekly)}/wk`, mo: `${f(monthly(weekly))}/mo` };
};
/** "about $880 a month" */
export const aboutMonth = (weekly: number | null | undefined) => (weekly == null ? "" : `about ${nzd(monthly(weekly))} a month`);

/** Watercare line label, naming the single service when the site connects to only one. */
export function watercareLabel(s: Pick<OfferSite, "watercare_services">, c: Pick<CostBreakdown, "singleService">): string {
  if (!c.singleService) return "Watercare connection charge";
  return `Watercare connection charge (${s.watercare_services === "wastewater" ? "wastewater" : "water"} only)`;
}

/** "rates $20, insurance $25, upkeep $12 a week, self-managed, 2 empty weeks a year" from Settings. */
export function runningNote(settings: Settings): string {
  const parts = [
    `rates ${nzd(Number(settings.run_rates_week ?? 0))}`,
    `insurance ${nzd(Number(settings.run_insurance_week ?? 0))}`,
    `upkeep ${nzd(Number(settings.run_maintenance_week ?? 0))} a week`,
    Number(settings.letting_fee_pct ?? 0) > 0 ? `letting fee ${Number(settings.letting_fee_pct)}% of rent` : "self-managed",
    `${Number(settings.vacancy_weeks ?? 0)} empty weeks a year`,
  ];
  return parts.join(", ");
}
/** "" at 100%, else "Rent shown at 90% of the local median for a house of the same size." */
export function rentFactorNote(settings: Settings): string {
  const f = Number(settings.rent_factor_pct ?? 100);
  return f === 100 ? "" : `Rent shown at ${f}% of the local median for a house with the same bedrooms.`;
}

/** Value message (offer page 4, mailer front, public page). No dollar figures, nothing tied to build cost. */
export const VALUE_COPY = {
  headline: "Two homes + an income. Worth more than a house on its own.",
  line: "A section with a second home and a rental income appeals to families wanting room for parents or adult kids, and to investors wanting income.",
};

/** "$636–710": the local lower-upper quartile rent, after the granny flat rent factor; null when unknown. */
export function flatRentRange(s: OfferSite, p: "3bed" | "2bed", settings: Settings): string | null {
  const lq = flatRent(p === "3bed" ? s.rent_3bed_lq : s.rent_2bed_lq, settings), uq = flatRent(p === "3bed" ? s.rent_3bed_uq : s.rent_2bed_uq, settings);
  return lq == null || uq == null ? null : `${nzd(lq)}–${Math.round(uq).toLocaleString("en-NZ")}`;
}

/** "plusonehomes.co.nz" from "https://plusonehomes.co.nz/" */
export const shortWeb = (url: string | null | undefined) => (url ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
type CompanySettings = Partial<Pick<Settings, "company_legal_name" | "company_number" | "nzbn" | "gst_number" | "contact_email" | "contact_phone" | "website" | "postal_address">>;
const t = (v: string | null | undefined) => (v ?? "").trim();
/** Footer line: "Plus One Homes Limited · Company no. 1234567 · plusonehomes.co.nz · 09 555 0123"; blanks left out ("" if all blank). */
export function companyLine(settings: CompanySettings): string {
  return [t(settings.company_legal_name), t(settings.company_number) && `Company no. ${t(settings.company_number)}`,
    shortWeb(settings.website), t(settings.contact_phone)].filter(Boolean).join(" · ");
}
/** Every company detail that is filled in, as [label, value] pairs, for the agreement and documents. */
export function companyDetails(settings: CompanySettings): [string, string][] {
  const rows: [string, string][] = [
    ["Company", t(settings.company_legal_name)], ["Company number", t(settings.company_number)], ["NZBN", t(settings.nzbn)],
    ["GST number", t(settings.gst_number)], ["Postal address", t(settings.postal_address)], ["Email", t(settings.contact_email)],
    ["Phone", t(settings.contact_phone)], ["Website", shortWeb(settings.website)],
  ];
  return rows.filter(([, v]) => v);
}
/** Contact details from Settings and the site's closer; each empty when not set. */
export function contactInfo(s: Pick<OfferSite, "closer_name" | "assigned_closer">, settings: Pick<Settings, "contact_phone" | "website">) {
  const closer = (s.closer_name ?? "").trim();
  return { phone: (settings.contact_phone ?? "").trim(), web: shortWeb(settings.website), closer: closer ? `Your local contact: ${closer}` : "" };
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
.nw{white-space:nowrap}
.logo{white-space:nowrap;flex:none}
.logo .mark{flex:none}
`;

/** The Plus One mark: two house outlines and a coral plus (from design/). */
export function logoMark(stroke = "#1F4D3A", width = 52): string {
  const h = Math.round((width * 40) / 52);
  return `<svg class="mark" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}" viewBox="0 0 52 40" aria-hidden="true"><path d="M3 20 L15 9 L27 20 V36 H3 Z" fill="none" stroke="${stroke}" stroke-width="3" stroke-linejoin="round"/><path d="M21 23 L31 14 L41 23 V36 H27" fill="none" stroke="${stroke}" stroke-width="3" stroke-linejoin="round"/><path d="M44 4 V16 M38 10 H50" stroke="#F2694B" stroke-width="3.5" stroke-linecap="round"/></svg>`;
}
/** mark + "Plus One Homes" wordmark */
export function logo(opts: { light?: boolean; size?: number; word?: string } = {}): string {
  const ink = opts.light ? "#F7F4EE" : "#1F4D3A";
  const size = opts.size ?? 22;
  return `<span class="logo" style="display:inline-flex;align-items:center;gap:${Math.round(size * 0.55)}px;color:${ink};font:800 ${size}px/1 'Plus Jakarta Sans',Inter,sans-serif;letter-spacing:-.01em">${logoMark(ink, Math.round(size * 2.35))}${opts.word ?? "Plus One Homes"}</span>`;
}
export const LOGO_SVG = logo();
export const LOGO_SVG_LIGHT = logo({ light: true });

export function htmlDoc(title: string, pageCss: string, body: string): string {
  return `<!doctype html><html lang="en-NZ"><head><meta charset="utf-8"><title>${esc(title)}</title>${FONT_LINK}<style>${BASE_CSS}${pageCss}</style></head><body>${body}</body></html>`;
}
