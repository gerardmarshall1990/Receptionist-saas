/** A5 mailers (front + back per site), print-ready, with an A5 cover sheet per route. Addressed to "The Homeowner". */
import { nzd, signedNzd, productLabel, type Product } from "../finance";
import { planSvg } from "../plan";
import type { Settings } from "../types";
import { DISCLAIMER, esc, htmlDoc, LOGO_SVG, LOGO_SVG_LIGHT, numbersFor, qrSvg, sa2Name, shortAddress, siteUrl, type OfferSite } from "./common";

export const MAILER_COPY = {
  frontHeadline: "Your backyard could earn you",
  frontSub: "a week, with a brand-new granny flat and $0 upfront.",
  backTitle: "How it works",
  backPoints: [
    "We've checked your section: a granny flat fits, clear of boundaries and buildings.",
    "100% financed. Nothing to pay upfront.",
    "The tenant's rent covers the repayments, and the surplus is yours.",
    "Consent-exempt design: no building consent needed.",
  ],
};

const PAGE_CSS = `
@page{size:A5;margin:0}
.page{width:148mm;height:210mm;padding:10mm}
.front{background:#1F4D3A;color:#fff}
.front .to{font-size:9pt;color:#BFD0C6;margin-top:8mm}
.front .addr{font-size:14pt;font-weight:800;margin-top:1mm}
.front h1{font-size:19pt;line-height:1.15;font-weight:800;margin-top:12mm}
.front .big{font-size:56pt;font-weight:800;color:#F2694B;letter-spacing:-.03em;line-height:1;margin:3mm 0}
.front .sub{font-size:13pt;color:#DDE8E1;line-height:1.35}
.front .bottom{position:absolute;left:10mm;right:10mm;bottom:10mm;display:flex;justify-content:space-between;align-items:flex-end}
.qrbox{background:#fff;border-radius:3mm;padding:3mm;text-align:center;font-size:7pt;color:#4A5A52;font-weight:700}
.back h2{font-size:15pt;font-weight:800;margin:5mm 0 3mm}
.back li{font-size:9.5pt;line-height:1.4;margin:0 0 2mm 4mm;color:#4A5A52}
.mini{display:flex;gap:3mm;margin-top:4mm}
.mini .c{flex:1;background:#fff;border:1px solid #E2DDD2;border-radius:3mm;padding:3mm;font-size:8.5pt}
.mini .c.best{border:1.5px solid #F2694B}
.mini .s{font-size:15pt;font-weight:800;color:#1F4D3A}
.plan{background:#fff;border:1px solid #E2DDD2;border-radius:3mm;overflow:hidden;margin-top:3mm}
.foot{position:absolute;left:10mm;right:10mm;bottom:6mm;font-size:6.5pt;color:#7D8A83}
.cover-sheet h1{font-size:20pt;font-weight:800;margin:6mm 0 2mm}
.cover-sheet table{width:100%;border-collapse:collapse;font-size:8pt;margin-top:4mm}
.cover-sheet td{border-bottom:1px solid #E2DDD2;padding:1.2mm 1mm}
`;

export interface MailerRoute { name: string; subtitle?: string; sites: OfferSite[] }

async function front(s: OfferSite, settings: Settings) {
  const n = numbersFor(s, settings);
  const best: Product = n.best ?? (s.fits_3bed ? "3bed" : "2bed");
  const v = n[best];
  return `<section class="page front">
    ${LOGO_SVG_LIGHT}
    <div class="to">To The Homeowner</div>
    <div class="addr">${esc(shortAddress(s.address))}</div>
    <h1>${esc(MAILER_COPY.frontHeadline)}</h1>
    <div class="big num">${v.surplus != null && v.surplus > 0 ? nzd(v.surplus) : nzd(v.rent)}</div>
    <div class="sub">${v.surplus != null && v.surplus > 0 ? esc(MAILER_COPY.frontSub) : "a week in rent, with a brand-new granny flat and $0 upfront."}</div>
    <div class="bottom">
      <div style="font-size:9pt;color:#DDE8E1">${esc(productLabel(best, settings))} granny flat<br>${settings.contact_phone ? `<b style="color:#fff;font-size:12pt">${esc(settings.contact_phone)}</b>` : ""}</div>
      <div class="qrbox">${await qrSvg(siteUrl(s.site_id), 80)}<div>Your plan &amp; numbers</div></div>
    </div>
  </section>`;
}

async function back(s: OfferSite, settings: Settings) {
  const n = numbersFor(s, settings);
  const best: Product = n.best ?? (s.fits_3bed ? "3bed" : "2bed");
  const opts = (["3bed", "2bed"] as const).filter((k) => n[k].fits);
  return `<section class="page back">
    ${LOGO_SVG}
    <div class="plan">${planSvg(s.plan, { width: 520, height: 250, product: best }).replace('width="520" height="250"', 'width="100%"')}</div>
    <div class="mini">${opts.map((k) => `<div class="c ${n.best === k ? "best" : ""}"><b>${esc(productLabel(k, settings))}</b>${n.best === k ? ' <span class="best-tag" style="font-size:6pt">Best return</span>' : ""}<div class="s num">${signedNzd(n[k].surplus)}<span style="font-size:8pt;color:#7D8A83;font-weight:600"> /wk</span></div>rent ${nzd(n[k].rent)} − repay ${nzd(n[k].repayment)}</div>`).join("")}</div>
    <h2>${esc(MAILER_COPY.backTitle)}</h2>
    <ul>${MAILER_COPY.backPoints.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
    <p style="font-size:9pt;margin-top:2mm"><b>Scan the code on the front</b>${settings.contact_phone ? ` or call <b>${esc(settings.contact_phone)}</b>` : ""}${settings.website ? ` · ${esc(settings.website)}` : ""}</p>
    <div class="foot">${esc(DISCLAIMER)} ${settings.rate}% over ${settings.term_years} yrs; median rents for ${esc(sa2Name(s.sa2))} (Tenancy Services bond data).</div>
  </section>`;
}

function coverSheet(r: MailerRoute) {
  return `<section class="page cover-sheet">
    ${LOGO_SVG}
    <h1>${esc(r.name)}</h1>
    <div style="font-size:10pt;color:#4A5A52">${r.subtitle ? esc(r.subtitle) + " · " : ""}${r.sites.length} mailers in walking order · printed ${new Date().toLocaleDateString("en-NZ")}</div>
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
