/**
 * 5-page A4 offer pack: 1 cover, 2 your site, 3 the numbers, 4 what you build (value), 5 next steps.
 * Placeholder layout in the brand until design/offer is added; copy is kept in one place (COPY) for easy edits.
 */
import { nzd, signedNzd, productLabel, type Product } from "../finance";
import { planSvg } from "../plan";
import type { Settings } from "../types";
import { DISCLAIMER, esc, htmlDoc, LOGO_SVG, LOGO_SVG_LIGHT, numbersFor, qrSvg, rentSourceLine, sa2Name, shortAddress, siteUrl, type OfferSite } from "./common";

export const COPY = {
  coverKicker: "A personal offer for",
  coverHeadline: "A brand-new granny flat in your backyard. $0 upfront.",
  coverSub: "The rent covers the repayments, so the flat pays for itself from day one.",
  siteTitle: "It fits. Here's where.",
  siteBody: "We've checked your section against the granny-flat exemption: at least 2 m from every boundary and from the house and other buildings, on a flat enough spot with room to get it in.",
  numbersTitle: "The numbers, week by week",
  valueTitle: "What you're building",
  valueBody: "Every rent payment pays down the loan. Here's how much of it you'll own outright over time. We don't put a number on what the flat adds to your property's value. Ask a registered valuer for that.",
  stepsTitle: "Four steps to your granny flat",
  steps: [
    ["Free site visit", "We confirm the spot, access and services with you at home. No obligation."],
    ["Finance approval", "We arrange 100% finance with our lending partner. Nothing to pay upfront."],
    ["Build & delivery", "Your flat is built off-site and craned or trucked in, then connected."],
    ["Tenant in, rent on", "We can help find a tenant. The rent covers the repayments."],
  ],
};

const PAGE_CSS = `
@page{size:A4;margin:0}
.page{width:210mm;height:297mm;padding:16mm 16mm 14mm}
.foot{position:absolute;left:16mm;right:16mm;bottom:9mm;display:flex;justify-content:space-between;align-items:center;font-size:7.5pt;color:#7D8A83;border-top:1px solid #E2DDD2;padding-top:3mm}
.kick{font-size:10pt;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#B8432A}
h1{font-size:30pt;line-height:1.05;font-weight:800;letter-spacing:-.02em}
h2{font-size:22pt;font-weight:800;letter-spacing:-.015em;margin-bottom:5mm}
p{font-size:11pt;line-height:1.5;color:#4A5A52}
.cover{background:#1F4D3A;color:#fff}
.cover h1{color:#fff;margin:8mm 0 5mm;font-size:34pt}
.cover p{color:#DDE8E1;font-size:13pt}
.cover .addr{font-size:18pt;font-weight:800;color:#fff;margin-top:3mm}
.hero{margin-top:14mm;background:#F7F4EE;color:#14231C;border-radius:6mm;padding:9mm 10mm;display:flex;justify-content:space-between;align-items:center;gap:8mm}
.hero .big{font-size:46pt;font-weight:800;color:#1F4D3A;letter-spacing:-.03em;line-height:1}
.hero .lbl{font-size:10pt;color:#4A5A52;font-weight:600}
.qrbox{background:#fff;border-radius:4mm;padding:4mm;text-align:center;font-size:8pt;color:#4A5A52;font-weight:600}
.cards{display:flex;gap:6mm}
.card{flex:1;background:#fff;border:1px solid #E2DDD2;border-radius:5mm;padding:6mm}
.card.best{border:2px solid #F2694B}
.card h3{font-size:13pt;font-weight:800;display:flex;justify-content:space-between;align-items:center}
.rowv{display:flex;justify-content:space-between;font-size:10.5pt;padding:2.2mm 0;border-bottom:1px solid #EFEAE0}
.rowv b{font-weight:800;white-space:nowrap;padding-left:3mm}
.surplus{font-size:26pt;font-weight:800;color:#1F4D3A;margin-top:4mm}
.surplus.neg{color:#B8432A}
.facts{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm;margin-top:6mm}
.fact{background:#fff;border:1px solid #E2DDD2;border-radius:4mm;padding:4mm}
.fact .v{font-size:15pt;font-weight:800}
.fact .l{font-size:8.5pt;color:#7D8A83;font-weight:600}
.plan{background:#fff;border:1px solid #E2DDD2;border-radius:5mm;overflow:hidden;margin-top:4mm}
.src{font-size:8.5pt;color:#7D8A83;margin-top:4mm;line-height:1.45}
.bars{margin-top:6mm}
.bar{display:flex;align-items:center;gap:4mm;margin:4mm 0}
.bar .y{width:18mm;font-weight:800;font-size:11pt}
.bar .t{flex:1;height:9mm;background:#EFEAE0;border-radius:2mm;position:relative;overflow:hidden}
.bar .f{position:absolute;left:0;top:0;bottom:0;background:#1F4D3A}
.bar .v{width:34mm;text-align:right;font-weight:800;font-size:12pt}
.steps{counter-reset:s;margin-top:6mm}
.step{display:flex;gap:6mm;margin-bottom:7mm;align-items:flex-start}
.step .n{flex:none;width:12mm;height:12mm;border-radius:6mm;background:#F2694B;color:#fff;font-weight:800;font-size:14pt;display:grid;place-items:center}
.step h3{font-size:14pt;font-weight:800;margin-bottom:1mm}
.cta{margin-top:8mm;background:#1F4D3A;color:#fff;border-radius:6mm;padding:8mm 10mm;display:flex;justify-content:space-between;align-items:center}
.cta .p{font-size:20pt;font-weight:800}
.cta p{color:#DDE8E1}
.notyet{margin-top:6mm;background:#fff;border:1px dashed #B8432A;border-radius:4mm;padding:4mm 6mm;font-size:9.5pt;color:#4A5A52}
.notyet b{color:#B8432A;font-size:10pt}
.notyet ul{margin:1.5mm 0 0 5mm}
`;

function foot(n: number, s: OfferSite, settings: Settings, light = false) {
  return `<div class="foot" style="${light ? "color:#BFD0C6;border-color:rgba(255,255,255,.2)" : ""}"><span>${esc(DISCLAIMER)}</span><span>${esc(shortAddress(s.address))} · ${n}/5${settings.website ? " · " + esc(settings.website) : ""}</span></div>`;
}

export async function offerHtml(s: OfferSite, settings: Settings): Promise<string> {
  const n = numbersFor(s, settings);
  const best: Product = n.best ?? (s.fits_3bed ? "3bed" : "2bed");
  const b = n[best];
  const qr = await qrSvg(siteUrl(s.site_id), 110);
  const qrBig = await qrSvg(siteUrl(s.site_id), 140);
  const options = (["3bed", "2bed"] as const).filter((k) => n[k].fits);
  // costs the offer can't include yet (blank in Settings)
  const notCounted = [
    ...(options.some((k) => n[k].costs.dc === 0) ? ["Council development contribution (rate not set)"] : []),
    ...(options.some((k) => n[k].costs.igc == null) ? ["Watercare connection charge (Infrastructure Growth Charge), awaiting Watercare's figure"] : []),
  ];

  const cover = `<section class="page cover">
    ${LOGO_SVG_LIGHT}
    <div style="margin-top:28mm" class="kick" ><span style="color:#F2694B">${esc(COPY.coverKicker)}</span></div>
    <div class="addr">${esc(shortAddress(s.address))}</div>
    <div style="color:#BFD0C6;font-size:11pt;margin-top:1mm">${esc(s.suburb)} · for The Homeowner</div>
    <h1>${esc(COPY.coverHeadline)}</h1>
    <p>${esc(COPY.coverSub)}</p>
    <div class="hero">
      <div><div class="lbl">${esc(productLabel(best, settings))} · estimated weekly surplus</div>
        <div class="big num">${b.surplus != null ? signedNzd(b.surplus) : "—"}</div>
        <div class="lbl" style="margin-top:2mm">rent ${nzd(b.rent)} − repayments ${nzd(b.repayment)} a week</div></div>
      <div class="qrbox">${qr}<div style="margin-top:2mm">Scan for your<br>plan &amp; numbers</div></div>
    </div>
    ${settings.contact_phone ? `<p style="margin-top:10mm;font-size:12pt;color:#fff"><b>Call ${esc(settings.contact_phone)}</b>${settings.website ? ` · ${esc(settings.website)}` : ""}</p>` : ""}
    ${foot(1, s, settings, true)}
  </section>`;

  const site = `<section class="page">
    ${LOGO_SVG}
    <div class="kick" style="margin-top:8mm">Your site</div>
    <h2>${esc(COPY.siteTitle)}</h2>
    <p>${esc(COPY.siteBody)}</p>
    <div class="plan">${planSvg(s.plan, { width: 680, height: 470, product: best }).replace('width="680" height="470"', 'width="100%"')}</div>
    <div class="facts">
      <div class="fact"><div class="v">${Math.round(s.site_m2).toLocaleString()} m²</div><div class="l">Section size</div></div>
      <div class="fact"><div class="v">${esc(productLabel(best, settings))}</div><div class="l">Shown on the plan ${n.best ? '<span class="best-tag" style="font-size:7pt">Best return</span>' : ""}</div></div>
      <div class="fact"><div class="v">2 m</div><div class="l">Clear of boundaries &amp; buildings</div></div>
    </div>
    <p class="src">Plan drawn from LINZ parcel and building outlines; orange = flat footprint, dashed = eaves and the 2 m setback. ${b.crane ? "Access is narrow: the flat is craned in (included in the cost)." : ""} Final position confirmed at the site visit.</p>
    ${foot(2, s, settings)}
  </section>`;

  const card = (k: Product) => {
    const v = n[k];
    return `<div class="card ${n.best === k ? "best" : ""}">
      <h3>${esc(productLabel(k, settings))} ${n.best === k ? '<span class="best-tag">Best return</span>' : ""}</h3>
      <div style="margin-top:4mm">
        <div class="rowv"><span>Granny flat</span><b class="num">${nzd(v.costs.unit)}</b></div>
        <div class="rowv"><span>Site works${v.crane ? " + crane" : ""}</span><b class="num">${nzd(v.costs.site + v.costs.crane)}</b></div>
        <div class="rowv"><span>Council contributions</span><b class="num">${nzd(v.costs.dc)}</b></div>
        <div class="rowv"><span>Watercare connection charge</span><b class="num">${v.costs.igc == null ? '<span style="font-weight:600;color:#7D8A83">not yet counted</span>' : nzd(v.costs.igc)}</b></div>
        <div class="rowv" style="border-bottom:1.5px solid #14231C"><span><b>All-in cost</b></span><b class="num">${nzd(v.allIn)}</b></div>
        <div class="rowv"><span>You pay upfront</span><b class="num">$0</b></div>
        <div class="rowv"><span>Weekly rent (median)</span><b class="num">${nzd(v.rent)}</b></div>
        <div class="rowv"><span>Weekly repayment</span><b class="num">${nzd(v.repayment)}</b></div>
      </div>
      <div class="surplus num ${v.surplus != null && v.surplus < 0 ? "neg" : ""}">${v.surplus != null ? signedNzd(v.surplus) : "—"}<span style="font-size:11pt;font-weight:600;color:#7D8A83"> a week</span></div>
      <p class="src">${esc(rentSourceLine(s, k))}</p>
    </div>`;
  };
  const numbers = `<section class="page">
    ${LOGO_SVG}
    <div class="kick" style="margin-top:8mm">The numbers</div>
    <h2>${esc(COPY.numbersTitle)}</h2>
    <p style="margin-bottom:6mm">Fully financed at ${settings.rate}% over ${settings.term_years} years. The tenant's rent pays the loan; anything left over is yours each week.</p>
    <div class="cards">${options.map(card).join("")}</div>
    ${notCounted.length ? `<div class="notyet"><b>Not yet counted</b><ul>${notCounted.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
    <p class="src">Weekly repayment = loan × r ÷ (1 − (1 + r)<sup>−n</sup>), r = ${settings.rate}% ÷ 52, n = ${settings.term_years} × 52 weeks.
      Council contributions = ${nzd(b.costs.dcPerHue)} per household unit equivalent (${s.ipa ? "Investment Priority Area" : "standard area"}) × ${b.costs.hueFactor} for a ${b.costs.small ? "small" : "larger"} unit, Auckland Council Contributions Policy 2025.
      Rents are medians for ${esc(sa2Name(s.sa2))}; your rent may be higher or lower.</p>
    ${foot(3, s, settings)}
  </section>`;

  const max = b.allIn;
  const value = `<section class="page">
    ${LOGO_SVG}
    <div class="kick" style="margin-top:8mm">The value</div>
    <h2>${esc(COPY.valueTitle)}</h2>
    <p>${esc(COPY.valueBody)}</p>
    <div class="card" style="margin-top:8mm">
      <h3>${esc(productLabel(best, settings))}: loan paid down</h3>
      <div class="bars">
        ${([5, 10, 20, 30] as const).map((y) => `<div class="bar"><div class="y">Year ${y}</div><div class="t"><div class="f" style="width:${Math.min(100, (100 * b.paidDown[y]) / max).toFixed(1)}%"></div></div><div class="v num">${nzd(b.paidDown[y])}</div></div>`).join("")}
      </div>
      <p class="src">Of a ${nzd(b.allIn)} loan at ${settings.rate}% over ${settings.term_years} years, paid by the rent. Year ${settings.term_years >= 30 ? 30 : settings.term_years}: the flat is fully paid off.</p>
    </div>
    <div class="facts" style="grid-template-columns:repeat(2,1fr)">
      <div class="fact"><div class="v">$0</div><div class="l">Upfront</div></div>
      <div class="fact"><div class="v">${b.surplus != null ? signedNzd(b.surplus * 52) : "—"}</div><div class="l">Estimated surplus a year</div></div>
    </div>
    ${foot(4, s, settings)}
  </section>`;

  const steps = `<section class="page">
    ${LOGO_SVG}
    <div class="kick" style="margin-top:8mm">Next steps</div>
    <h2>${esc(COPY.stepsTitle)}</h2>
    <div class="steps">${COPY.steps.map(([h, t], i) => `<div class="step"><div class="n">${i + 1}</div><div><h3>${esc(h)}</h3><p>${esc(t)}</p></div></div>`).join("")}</div>
    <div class="cta">
      <div><div class="p">Book your free site visit</div><p>${settings.contact_phone ? `Call ${esc(settings.contact_phone)} or scan` : "Scan"} the code to see your plan and leave your details.</p></div>
      <div class="qrbox">${qrBig}</div>
    </div>
    ${foot(5, s, settings)}
  </section>`;

  return htmlDoc(`Offer · ${shortAddress(s.address)}`, PAGE_CSS, cover + site + numbers + value + steps);
}
