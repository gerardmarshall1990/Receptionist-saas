/** A5 mailers (front + back per site, design/offer/MailerFront + MailerBack), print-ready, with an A5 cover sheet per route. Addressed to "the homeowner" only. */
import { nzd, signedNzd, type Product } from "../finance";
import type { Settings } from "../types";
import {
  aboutMonth, bedroom, companyLine, contactInfo, DISCLAIMER, displayAddress, esc, htmlDoc, LOGO_SVG, logo, numbersFor, nw, productArea, qrSvg, shortAddress,
  siteUrl, streetAddress, VALUE_COPY, weekMonth, type OfferSite,
} from "./common";
import { sitePlanSvg } from "./sitePlan";

export const MAILER_COPY = {
  frontTo: "For the homeowner at",
  frontHeadline: "Your section fits a granny flat.",
  frontFoot: "Renting? Please pass this to your landlord.",
  backKicker: "Your site plan",
  backCta: "Scan for your free site check",
};

const PAGE_CSS = `
@page{size:A5;margin:0}
html,body{background:#F7F4EE}
.page{width:148mm;height:210mm;display:flex;flex-direction:column;background:#F7F4EE;color:#14231C}
.front{background:#1F4D3A;color:#F7F4EE;position:relative}
.front .top{padding:40px 44px 0;display:flex;align-items:center}
.front .hd{padding:36px 44px 0;display:flex;flex-direction:column;gap:14px;position:relative;z-index:1}
.front .to{font-size:15px;color:#CFE3D8}
.front .addr{font-size:24px;font-weight:700;line-height:1.2}
.front h1{margin-top:6px;font-size:52px;line-height:1;font-weight:800;letter-spacing:-1.8px}
.front .cards{margin:28px 44px 0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;position:relative;z-index:1}
.front .cards>div{border-radius:14px;padding:18px;color:#14231C}
.front .cards>div{display:flex;flex-direction:column}
.front .cards .l{font-size:13px;line-height:1.3;min-height:34px}
.front .cards .m{font-size:13px;font-weight:600}
.front .cards .v{font-size:40px;font-weight:800;letter-spacing:-1px;white-space:nowrap}
.front .cards .v span{font-size:16px;letter-spacing:0}
.front .blurb{margin:18px 44px 0;font-size:13.5px;line-height:1.45;color:#E4EEE8;position:relative;z-index:1}
.front .blurb b{display:block;font-size:19px;line-height:1.2;font-weight:800;color:#F7F4EE;margin-bottom:6px;letter-spacing:-.2px}
.front .art{position:absolute;left:0;bottom:64px}
.co{font-size:10px;opacity:.85;margin-top:2px}
.front .bot>div:first-child{flex:1;min-width:0}
.front .bot>div:last-child{white-space:nowrap;margin-left:16px}
.front .bot{position:absolute;left:0;right:0;bottom:0;height:64px;background:#173D2E;display:flex;align-items:center;justify-content:space-between;padding:0 44px;font-size:12px;color:#CFE3D8}
.back .hd{padding:34px 40px 0;display:flex;flex-direction:column;gap:12px}
.back .k{font-size:14px;font-weight:600;color:#B8432A}
.back .t{font-size:26px;font-weight:800;line-height:1.12;letter-spacing:-.5px;color:#1F4D3A}
.back .plan{background:#fff;border:1px solid #E2DCD0;border-radius:12px;padding:12px}
.back .plan svg{display:block;width:100%;height:auto}
.back table{width:100%;border-collapse:collapse;font-size:14px}
.back th{font-weight:600;padding:6px 0;color:#4A5A52;text-align:right;border-bottom:2px solid #1F4D3A}
.back th:first-child{text-align:left}
.back td{padding:5px 0;border-bottom:1px solid #E2DCD0;text-align:right;font-weight:700;width:110px;white-space:nowrap}
.back td:first-child{text-align:left;font-weight:400;width:auto;white-space:normal}
.back tr.b td{font-weight:800}
.back tr:last-child td{border-bottom:0}
.back .cta{margin-top:auto;background:#1F4D3A;color:#F7F4EE;padding:22px 40px;display:flex;gap:22px;align-items:center}
.back .qr{flex:none;width:112px;height:112px;background:#F7F4EE;border-radius:10px;display:flex;align-items:center;justify-content:center}
.back .fine{background:#173D2E;color:#CFE3D8;padding:10px 40px 14px;font-size:11.5px;line-height:1.4}
.cover-sheet{padding:10mm}
.cover-sheet h1{font-size:20pt;font-weight:800;margin:6mm 0 2mm}
.cover-sheet table{width:100%;border-collapse:collapse;font-size:8pt;margin-top:4mm}
.cover-sheet td{border-bottom:1px solid #E2DCD0;padding:1.2mm 1mm}
`;

export interface MailerRoute { name: string; subtitle?: string; sites: OfferSite[] }

const beds = (p: Product) => (p === "3bed" ? "3" : "2");

/** Front illustration (design/offer/MailerFront). */
const FRONT_ART = `<svg class="art" viewBox="0 0 559 170" width="100%" height="170" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
  <rect x="0" y="130" width="559" height="40" fill="#173D2E"/>
  <path d="M60 130 V82 L130 36 L200 82 V130 Z" fill="#F7F4EE"/>
  <rect x="112" y="96" width="30" height="34" fill="#1F4D3A"/>
  <path d="M300 130 V92 L362 56 L424 92 V130 Z" fill="#F2694B"/>
  <rect x="348" y="100" width="26" height="30" fill="#14231C"/>
  <path d="M480 30 V74 M458 52 H502" stroke="#F2694B" stroke-width="9" stroke-linecap="round"/>
</svg>`;

async function front(s: OfferSite, settings: Settings) {
  const n = numbersFor(s, settings);
  const best: Product = n.best ?? (s.fits_3bed ? "3bed" : "2bed");
  const v = n[best];
  const addr = displayAddress(s);
  const addrSize = addr.length <= 34 ? 24 : 20;
  const right = v.surplus != null && v.surplus > 0
    ? `<div style="background:#F2694B"><div class="l">Left after repayments, before running costs</div><div class="v" style="font-size:${signedNzd(v.surplus).length > 5 ? 34 : 40}px">${signedNzd(v.surplus)}<span>/wk</span></div><div class="m">${esc(aboutMonth(v.surplus))}</div></div>`
    : `<div style="background:#F2694B"><div class="l">Likely rent, ${nw(`${beds(best)}-bed`)}</div><div class="v">${v.rent == null ? "—" : `${nzd(v.rent)}<span>/wk</span>`}</div>${v.rent == null ? "" : `<div class="m">${esc(aboutMonth(v.rent))}</div>`}</div>`;
  return `<section class="page front">
    <div class="top">${logo({ light: true, size: 18 })}</div>
    <div class="hd">
      <div class="to">${esc(MAILER_COPY.frontTo)}</div>
      <div class="addr" style="font-size:${addrSize}px">${esc(addr)}</div>
      <h1>${esc(MAILER_COPY.frontHeadline)}</h1>
    </div>
    <div class="cards">
      <div style="background:#F7F4EE"><div class="l" style="color:#4A5A52">Upfront from you</div><div class="v" style="color:#1F4D3A">$0</div><div class="m" style="color:#4A5A52">Fits a ${nw(bedroom(best))} home</div></div>
      ${right}
    </div>
    <div class="blurb"><b>${esc(VALUE_COPY.headline)}</b>${esc(VALUE_COPY.line)}</div>
    ${FRONT_ART}
    <div class="bot"><div>${esc(MAILER_COPY.frontFoot)}${companyLine(settings) ? `<div class="co">${esc(companyLine(settings))}</div>` : ""}</div><div>Estimates only. Not a valuation.</div></div>
  </section>`;
}

async function back(s: OfferSite, settings: Settings) {
  const n = numbersFor(s, settings);
  const best: Product = n.best ?? (s.fits_3bed ? "3bed" : "2bed");
  const fit = (["3bed", "2bed"] as const).filter((k) => n[k].fits);
  const opts: Product[] = fit.length ? fit : [best];
  const plan = sitePlanSvg(s.plan, { product: best, width: 640, height: 280, mode: "mailer", street: "Street", flatTitle: `New ${beds(best)}-bed`, flatDetail: `${productArea(best, settings)} m²` });
  const cell = (v: string, colour?: string) => `<td${colour ? ` style="color:${colour}"` : ""}>${v}</td>`;
  const signed = (k: Product, v: number | null) => cell(v == null ? "—" : signedNzd(v), k === n.best ? "#C94E33" : "#1F4D3A");
  const k$ = (v: number) => `$${Math.round(v / 1000)}k`;
  const allIn = opts.map((k) => `${k$(n[k].allIn)} (${nw(`${beds(k)}-bed`)})`).join(" or ");
  const c = contactInfo(s, settings);
  const contact = [c.phone ? `Call ${nw(c.phone)}` : "", c.web ? nw(c.web) : ""].filter(Boolean).join(" · ");
  return `<section class="page back">
    <div class="hd">
      <div class="k">${esc(MAILER_COPY.backKicker)}</div>
      <div class="t">Here's where it goes at ${esc(streetAddress(s))}.</div>
      <div class="plan">${plan}</div>
    </div>
    <div style="padding:12px 40px 0">
      <table>
        <thead><tr><th>Per week</th>${opts.map((k) => `<th>${nw(`${beds(k)}-bed`)}</th>`).join("")}</tr></thead>
        <tbody>
          <tr><td>Local rent</td>${opts.map((k) => cell(nzd(n[k].rent))).join("")}</tr>
          <tr><td>Loan repayment</td>${opts.map((k) => cell(nzd(n[k].repayment))).join("")}</tr>
          <tr class="b"><td style="color:#1F4D3A">Left after repayments</td>${opts.map((k) => signed(k, n[k].surplus)).join("")}</tr>
          <tr><td>Typical running costs</td>${opts.map((k) => cell(n[k].running ? nzd(n[k].running.total) : "—")).join("")}</tr>
          <tr class="b"><td style="color:#1F4D3A">Left after running costs</td>${opts.map((k) => signed(k, n[k].net)).join("")}</tr>
        </tbody>
      </table>
      <div style="font-size:12px;color:#4A5A52;margin-top:6px">All-in ${allIn} including site works and council and Watercare charges. $0 upfront, ${esc(`${settings.rate}% over ${settings.term_years} years`)}.</div>
    </div>
    <div class="cta">
      <div class="qr">${await qrSvg(siteUrl(s.site_id), 92)}</div>
      <div style="display:flex;flex-direction:column;gap:5px">
        <div style="font-size:22px;font-weight:800;line-height:1.15">${esc(MAILER_COPY.backCta)}</div>
        ${contact ? `<div style="font-size:15px;font-weight:800">${contact}</div>` : ""}
        ${c.closer ? `<div style="font-size:14px">${esc(c.closer)}</div>` : ""}
        <div style="font-size:13px;opacity:.85">No obligation.</div>
      </div>
    </div>
    <div class="fine">${esc(DISCLAIMER)} Your lender and adviser confirm the final figures.${companyLine(settings) ? `<div class="co">${esc(companyLine(settings))}</div>` : ""}</div>
  </section>`;
}

function coverSheet(r: MailerRoute) {
  return `<section class="page cover-sheet">
    ${LOGO_SVG}
    <h1>${esc(r.name)}</h1>
    <div style="font-size:10pt;color:#4A5A52">${r.subtitle ? esc(r.subtitle) + " · " : ""}${r.sites.length} mailers in walking order · printed ${new Date().toLocaleDateString("en-NZ", { timeZone: "Pacific/Auckland" })}</div>
    <table>${r.sites.map((s, i) => `<tr><td style="width:8mm;font-weight:800">${i + 1}</td><td>${esc(shortAddress(s.address))}</td><td style="color:#7D8A83">${esc(s.suburb)}</td></tr>`).join("")}</table>
  </section>`;
}

/** One print-ready document: per route a cover sheet, then front + back for each site (duplex). */
export async function mailersHtml(routes: MailerRoute[], settings: Settings, opts: { coverSheets?: boolean } = {}): Promise<string> {
  const parts: string[] = [];
  for (const r of routes) {
    if (opts.coverSheets !== false) parts.push(coverSheet(r), `<section class="page"></section>`); // blank back keeps duplex aligned
    for (const s of r.sites) parts.push(await front(s, settings), await back(s, settings));
  }
  return htmlDoc("Mailers", PAGE_CSS, parts.join(""));
}
