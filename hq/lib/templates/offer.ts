/**
 * 5-page A4 offer pack, rebuilt from design/offer: 1 cover (Main), 2 your site (Offer2Site), 3 your numbers
 * (Offer3Numbers), 4 your property value (OfferValue), 5 how it works + QR (Offer4Steps).
 * Every figure comes from the site row and Settings (finance.ts); the design's sample numbers are placeholders.
 * Pages are fixed 794 × 1123 CSS px (A4 at 96 dpi).
 */
import { nzd, signedNzd, type Product } from "../finance";
import type { Settings } from "../types";
import {
  DISCLAIMER, displayAddress, esc, footprintDims, htmlDoc, listJoin, logo, monthYear, numbersFor, productArea, qrSvg,
  rentArea, rentPeriodShort, streetName, siteUrl, type OfferSite,
} from "./common";
import { sitePlanSvg } from "./sitePlan";

/** drawn tick: serverless Chromium has no fallback font for U+2713 */
const TICK = `<svg width="11" height="9" viewBox="0 0 11 9" style="margin-right:6px;vertical-align:0" aria-hidden="true"><path d="M1 4.6 L4 7.5 L10 1.3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export const COPY = {
  coverKicker: "Your granny flat plan",
  coverSub: "We checked your section against the new granny flat rules. Here is where it goes, what it costs you upfront, and what it earns.",
  siteKicker: "Your site",
  siteBody: "Drawn from council and LINZ maps of your section. A designer confirms the exact spot on a site visit before anything is signed.",
  rulesTitle: "Checked against the 2026 granny flat rules",
  rules: ["Single storey, 70 m² or less", "2 m from every boundary", "2 m from the house and other buildings", "Under 50% site coverage", "Gentle slope, clear of flood paths", "One granny flat per site"],
  numbersKicker: "Your numbers",
  numbersTitle: "The rent pays the loan, with money left over.",
  numbersTitleShort: "The rent covers most of the loan.", // only when the best option's rent is below the repayment
  valueKicker: "Your property value",
  valueTitle: "A second home on your title, paid off by someone else.",
  valueBecomes: "A section with a second, rentable home can be worth more to buyers than the house alone. A registered valuer can give you your figure.",
  valueZero: "The loan covers the full cost, and the rent covers the loan, with money left over every week.",
  valuePoints: [
    ["More buyers", "Appeals to families wanting room for parents or adult kids, and to investors wanting rent."],
    ["A bigger asset", "Two homes on one section instead of one, with income that shows on paper."],
    ["Options later", "Rent it, house family, or sell the whole property with it."],
  ],
  stepsKicker: "How it works",
  stepsTitle: "Four steps. We run all of them.",
  faq: [
    ["Who owns it?", "You do. It's part of your property, like the house."],
    ["Building consent?", "Not needed under the 2026 rules. Council is notified before and after."],
    ["Can I sell it off?", "No. It stays with your section and can't be split onto its own title."],
  ],
  ctaTitle: "Book your free site check",
  ctaSmall: "No obligation. If you sign, you have 5 working days to change your mind.",
};

const PAGE_CSS = `
@page{size:A4;margin:0}
html,body{background:#F7F4EE}
.page{width:210mm;height:297mm;display:flex;flex-direction:column;background:#F7F4EE;color:#14231C}
.inner{padding:48px 64px 40px;gap:24px}
.hdr{display:flex;justify-content:space-between;align-items:center;font-size:13px;color:#4A5A52;gap:24px}
.hdr .brand{font-weight:800;color:#1F4D3A;white-space:nowrap}
.hdr .ad{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kick{font-size:16px;font-weight:600;color:#B8432A}
.ttl{display:flex;flex-direction:column;gap:10px}
h2{font-size:38px;line-height:1.08;font-weight:800;letter-spacing:-1px;color:#1F4D3A}
.lede{font-size:16px;line-height:1.55;color:#2E3B35;max-width:600px}
.foot{margin-top:auto;display:flex;justify-content:space-between;font-size:12px;color:#4A5A52;gap:24px}
.cards2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.cards2.one{grid-template-columns:minmax(0,1fr)}
.cards3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;font-size:14px;line-height:1.5}
.cards3 b{display:block;font-weight:800;color:#1F4D3A;margin-bottom:4px}
.white{background:#fff;border:1px solid #E2DCD0}
/* cover */
.cover .top{display:flex;align-items:center;justify-content:space-between;padding:48px 64px 0;gap:24px}
.cover .prep{font-size:13px;color:#4A5A52;white-space:nowrap}
.cover .head{padding:72px 64px 0;display:flex;flex-direction:column;gap:20px}
.cover h1{font-size:58px;line-height:1.04;font-weight:800;letter-spacing:-1.5px;color:#1F4D3A}
.cover .sub{font-size:19px;line-height:1.5;max-width:560px;color:#2E3B35}
.hero{margin:48px 64px 0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.hero>div{border-radius:16px;padding:24px}
.hero .l{font-size:14px}
.hero .v{font-size:44px;font-weight:800;letter-spacing:-1px;margin-top:6px;white-space:nowrap}
.hero .v span{font-size:18px;font-weight:600;letter-spacing:0}
.hero .s{font-size:13px;margin-top:4px}
.band{flex:1;min-height:250px;margin-top:48px;background:#1F4D3A;position:relative;display:flex;align-items:flex-end;overflow:hidden}
.band svg{position:absolute;left:0;bottom:0}
.band .f{position:relative;width:100%;padding:0 64px 40px;display:flex;justify-content:space-between;align-items:flex-end;color:#F7F4EE;font-size:13px}
/* site */
.planbox{border-radius:16px;padding:20px}
.planbox svg{display:block;width:100%;height:auto}
.facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 32px;font-size:15px}
.facts>div{display:flex;justify-content:space-between;gap:12px;border-bottom:1px solid #E2DCD0;padding-bottom:10px}
.facts span:first-child{color:#4A5A52}
.facts span:last-child{font-weight:700;text-align:right}
.rules{background:#1F4D3A;color:#F7F4EE;border-radius:16px;padding:22px 24px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px;font-size:14px}
.rules .t{grid-column:1/-1;font-weight:700;font-size:16px}
/* numbers */
.pc{border-radius:18px;padding:24px 26px;display:flex;flex-direction:column;gap:12px}
.pc.dark{background:#1F4D3A;color:#F7F4EE}
.pc .nm{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.pc .nm div:first-child{font-size:22px;font-weight:800}
.pc.light .nm div:first-child{color:#1F4D3A}
.badge{font-size:12px;background:#F2694B;color:#14231C;padding:4px 10px;border-radius:99px;font-weight:700;white-space:nowrap}
.pc .dm{font-size:13px;opacity:.85}
.pc.light .dm{color:#4A5A52;opacity:1}
.pc .bars{display:flex;flex-direction:column;gap:6px;font-size:13px}
.pc .bar{height:14px;border-radius:4px;background:#9CC2AA}
.pc .so{padding-top:12px;border-top:1px solid rgba(247,244,238,.25)}
.pc.light .so{border-top-color:#E2DCD0}
.pc .so .k{font-size:13px;opacity:.85}
.pc.light .so .k{color:#4A5A52;opacity:1}
.pc .big{font-size:48px;font-weight:800;letter-spacing:-1.5px;line-height:1.15;color:#1F4D3A}
.pc.dark .big{color:#F2694B}
.pc .yr{font-size:14px}
.pc.light .yr{color:#4A5A52}
.p3{gap:20px}
.p3 .detail td{padding:6px 0}
.p3 .detail td+td{padding-left:12px}
.detail{width:100%;border-collapse:collapse;font-size:14px}
.detail th{padding:7px 0;font-weight:600;color:#4A5A52;text-align:right;border-bottom:2px solid #1F4D3A}
.detail th:first-child{text-align:left}
.detail td{padding:7px 0;border-bottom:1px solid #E2DCD0;text-align:right;font-weight:700;white-space:nowrap}
.detail td:first-child{text-align:left;font-weight:400;white-space:normal}
.detail td.muted{font-weight:600;color:#7D8A83}
.detail tr.tot td{font-weight:800;border-top:1.5px solid #14231C}
.detail tr:last-child td{border-bottom:0}
.detail th+th,.detail td+td{width:130px;padding-left:12px}
.notyet{border-radius:14px;padding:16px 20px;font-size:13px;line-height:1.55;color:#2E3B35}
.notyet b{display:block;font-weight:700;color:#14231C;margin-bottom:4px}
/* value */
.vc{border-radius:18px;padding:26px}
.eq{border-radius:18px;padding:26px;display:flex;flex-direction:column;gap:16px}
.eq .grid{display:grid;grid-template-columns:90px minmax(0,1fr) 110px;gap:12px 14px;align-items:center;font-size:15px}
.eq .tr{height:22px;background:#E9E4DA;border-radius:4px}
.eq .fl{height:22px;border-radius:4px}
/* steps */
.steps{display:flex;flex-direction:column;gap:14px}
.step{display:flex;gap:20px;align-items:flex-start;border-radius:16px;padding:20px 22px}
.step .n{flex:none;width:44px;height:44px;border-radius:99px;background:#1F4D3A;color:#F7F4EE;font-weight:800;font-size:18px;display:flex;align-items:center;justify-content:center}
.step .n.c{background:#F2694B;color:#14231C}
.step h3{font-weight:800;font-size:18px}
.step p{font-size:15px;line-height:1.5;color:#2E3B35;margin-top:4px}
.cta{margin-top:auto;background:#1F4D3A;color:#F7F4EE;padding:40px 64px;display:flex;gap:36px;align-items:center}
.qr{flex:none;width:150px;height:150px;background:#F7F4EE;border-radius:12px;display:flex;align-items:center;justify-content:center}
.cta .t{font-size:30px;font-weight:800;line-height:1.1;letter-spacing:-.5px}
.cta .p{font-size:15px;line-height:1.5}
.cta .s{font-size:13px;line-height:1.5;opacity:.85}
.foot5{background:#173D2E;color:#CFE3D8;padding:14px 64px 22px;display:flex;justify-content:space-between;font-size:12px}
`;

const beds = (p: Product) => (p === "3bed" ? "3" : "2");
const perWeek = (v: number | null) => (v == null ? "—" : `${nzd(v)}/wk`);
const aboutYear = (v: number | null) => (v == null ? "" : `${nzd(Math.round((v * 52) / 100) * 100)}`);
/** hero figure size: 44px as designed, smaller for long figures so "/wk" stays inside the card */
const heroSize = (t: string) => (t.length <= 5 ? 44 : t.length <= 6 ? 38 : 32);
const round1000 = (v: number) => Math.round(v / 1000) * 1000;

function header(s: OfferSite) {
  return `<div class="hdr"><div class="brand">Plus One Homes</div><div class="ad">${esc(displayAddress(s))}</div></div>`;
}
function footer(n: number, extra = "") {
  return `<div class="foot"><div>${esc(DISCLAIMER)}${extra}</div><div style="white-space:nowrap">${n} / 5</div></div>`;
}
function title(kicker: string, h: string, lede?: string) {
  return `<div class="ttl"><div class="kick">${esc(kicker)}</div><h2>${esc(h)}</h2>${lede ? `<p class="lede">${esc(lede)}</p>` : ""}</div>`;
}

/** Cover illustration band (design/offer/Main): main house, new flat, tree, coral plus. */
const COVER_ART = `<svg viewBox="0 0 794 390" width="794" height="390" aria-hidden="true">
  <rect x="0" y="230" width="794" height="160" fill="#173D2E"/>
  <path d="M90 230 V150 L190 80 L290 150 V230 Z" fill="#F7F4EE"/>
  <rect x="160" y="170" width="40" height="60" fill="#1F4D3A"/>
  <rect x="220" y="160" width="44" height="34" fill="#CFE3D8"/>
  <path d="M430 230 V170 L520 116 L610 170 V230 Z" fill="#F2694B"/>
  <rect x="500" y="180" width="36" height="50" fill="#14231C"/>
  <rect x="552" y="176" width="40" height="28" fill="#FBD3C8"/>
  <path d="M690 70 V130 M660 100 H720" stroke="#F2694B" stroke-width="12" stroke-linecap="round"/>
  <circle cx="350" cy="228" r="22" fill="#2F6B4F"/><rect x="347" y="228" width="6" height="22" fill="#2F6B4F"/>
</svg>`;

export async function offerHtml(s: OfferSite, settings: Settings): Promise<string> {
  const n = numbersFor(s, settings);
  const best: Product = n.best ?? (s.fits_3bed ? "3bed" : "2bed");
  const b = n[best];
  const options = (["3bed", "2bed"] as const).filter((k) => n[k].fits);
  const shown = options.length ? options : [best];
  const addr = displayAddress(s);
  const area = (p: Product) => productArea(p, settings);

  // ---------- 1 cover ----------
  const headline = `${addr} fits a ${beds(best)}-bedroom granny flat.`;
  const h1Size = headline.length <= 58 ? 58 : headline.length <= 72 ? 50 : 44;
  const cover = `<section class="page cover">
    <div class="top">${logo({ size: 22 })}<div class="prep">Prepared for the homeowner · ${esc(monthYear())}</div></div>
    <div class="head">
      <div class="kick">${esc(COPY.coverKicker)}</div>
      <h1 style="font-size:${h1Size}px">${esc(headline)}</h1>
      <p class="sub">${esc(COPY.coverSub)}</p>
    </div>
    <div class="hero">
      <div style="background:#1F4D3A;color:#F7F4EE"><div class="l" style="opacity:.85">Upfront from you</div><div class="v">$0</div><div class="s" style="opacity:.85">Fully financed</div></div>
      <div class="white"><div class="l" style="color:#4A5A52">Likely rent</div><div class="v" style="color:#1F4D3A;font-size:${heroSize(nzd(b.rent))}px">${b.rent == null ? "—" : `${nzd(b.rent)}<span>/wk</span>`}</div><div class="s" style="color:#4A5A52">${beds(best)}-bed median, your area</div></div>
      <div style="background:#F2694B;color:#14231C"><div class="l">Left after repayments</div><div class="v" style="font-size:${heroSize(signedNzd(b.surplus))}px">${b.surplus == null ? "—" : `${signedNzd(b.surplus)}<span>/wk</span>`}</div><div class="s">${b.surplus == null ? "Rent figure to confirm" : `About ${aboutYear(b.surplus)} a year`}</div></div>
    </div>
    <div class="band">${COVER_ART}<div class="f"><div>${esc(DISCLAIMER)}</div><div>1 / 5</div></div></div>
  </section>`;

  // ---------- 2 your site ----------
  const dims = (p: Product) => footprintDims(s, p);
  const fitsTxt = options.length === 2 ? "3-bed or 2-bed" : options.length === 1 ? `${beds(options[0])}-bed only` : "To confirm";
  const crane = b.crane;
  const plan = sitePlanSvg(s.plan, {
    product: best, width: 640, height: 330, mode: "offer", street: streetName(s),
    flatTitle: `New ${beds(best)}-bed`, flatDetail: [dims(best), `${area(best)} m²`].filter(Boolean).join(" · "),
  });
  const fact = (k: string, v: string) => `<div><span>${esc(k)}</span><span>${esc(v)}</span></div>`;
  const site = `<section class="page inner">
    ${header(s)}
    ${title(COPY.siteKicker, `Room behind your house for a ${area(best)} m² home.`, COPY.siteBody)}
    <div class="planbox white">${plan}</div>
    <div class="facts">
      ${fact("Section size", `${Math.round(s.site_m2).toLocaleString("en-NZ")} m²`)}
      ${fact("Fits", fitsTxt)}
      ${fact("3-bed footprint", n["3bed"].fits ? dims("3bed") ?? `${area("3bed")} m²` : "Does not fit")}
      ${fact("2-bed footprint", n["2bed"].fits ? dims("2bed") ?? `${area("2bed")} m²` : "Does not fit")}
      ${fact("Delivery", crane ? "Crane lift, priced in" : "Truck delivery")}
      ${fact("Building consent", "Not needed")}
    </div>
    <div class="rules"><div class="t">${esc(COPY.rulesTitle)}</div>${COPY.rules.map((r) => `<div>${TICK}${esc(r)}</div>`).join("")}</div>
    ${footer(2)}
  </section>`;

  // ---------- 3 your numbers ----------
  const maxBar = Math.max(1, ...shown.flatMap((k) => [n[k].rent ?? 0, n[k].repayment]));
  const card = (k: Product) => {
    const v = n[k], dark = n.best ? n.best === k : k === best;
    const neg = v.surplus != null && v.surplus < 0;
    return `<div class="pc ${dark ? "dark" : "light white"}">
      <div class="nm"><div>${beds(k)}-bedroom</div>${n.best === k && shown.length > 1 ? '<div class="badge">Best return</div>' : ""}</div>
      <div class="dm">${esc([`${area(k)} m²`, dims(k)].filter(Boolean).join(" · "))}</div>
      <div class="bars">
        <div>Rent ${perWeek(v.rent)}</div>
        <div class="bar" style="width:${(((v.rent ?? 0) / maxBar) * 100).toFixed(1)}%"></div>
        <div style="margin-top:6px">Repayment ${perWeek(v.repayment)}</div>
        <div class="bar" style="width:${((v.repayment / maxBar) * 100).toFixed(1)}%;background:${dark ? "#F7F4EE" : "#CFD8D2"}"></div>
      </div>
      <div class="so">
        <div class="k">${neg ? "Short each week" : "Left over each week"}</div>
        <div class="big">${v.surplus == null ? "—" : signedNzd(v.surplus)}</div>
        <div class="yr">${v.surplus == null ? "no rent figure for this size" : `about ${aboutYear(v.surplus)} a year`}</div>
      </div>
    </div>`;
  };
  const row = (label: string, cell: (k: Product) => string, cls = "") => `<tr class="${cls}"><td>${label}</td>${shown.map((k) => cell(k)).join("")}</tr>`;
  const td = (v: string, cls = "") => `<td class="${cls}">${v}</td>`;
  const rentRange = (k: Product) => {
    const lq = k === "3bed" ? s.rent_3bed_lq : s.rent_2bed_lq, uq = k === "3bed" ? s.rent_3bed_uq : s.rent_2bed_uq;
    return lq == null || uq == null ? null : `${nzd(Number(lq))}–${Math.round(Number(uq)).toLocaleString("en-NZ")}`;
  };
  const anyRange = shown.some((k) => rentRange(k) != null);
  const igcMissing = shown.some((k) => n[k].costs.igc == null);
  const dcMissing = shown.some((k) => n[k].costs.dc === 0);
  const table = `<table class="detail">
    <thead><tr><th>The detail</th>${shown.map((k) => `<th>${beds(k)}-bed</th>`).join("")}</tr></thead>
    <tbody>
      ${row("Granny flat", (k) => td(nzd(n[k].costs.unit)))}
      ${row(`Site works${shown.some((k) => n[k].crane) ? " + crane" : ""}`, (k) => td(nzd(n[k].costs.site + n[k].costs.crane)))}
      ${row("Council contributions", (k) => (n[k].costs.dc === 0 ? td("not yet counted", "muted") : td(nzd(n[k].costs.dc))))}
      ${row("Watercare connection charge", (k) => (n[k].costs.igc == null ? td("not yet counted", "muted") : td(nzd(n[k].costs.igc))))}
      ${row("All-in cost", (k) => td(nzd(n[k].allIn)), "tot")}
      ${row("Paid by you upfront", () => td("$0"))}
      ${row(`Loan: ${settings.rate}% over ${settings.term_years} years, weekly`, (k) => td(perWeek(n[k].repayment)))}
      ${anyRange ? row("Local rent, typical range", (k) => td(rentRange(k) ?? "—")) : ""}
      ${row("Local rent, median", (k) => td(perWeek(n[k].rent)))}
    </tbody></table>`;
  const notCounted = ["higher rates and insurance", "upkeep", "letting fees", "empty weeks",
    ...(igcMissing ? ["the Watercare connection charge"] : []),
    ...(dcMissing ? ["the council development contribution (rate not set)"] : [])];
  const srcProduct: Product = (best === "3bed" ? s.rent_3bed_source : s.rent_2bed_source) ? best : best === "3bed" ? "2bed" : "3bed";
  const src = srcProduct === "3bed" ? s.rent_3bed_source : s.rent_2bed_source;
  const period = rentPeriodShort(src);
  const rentNote = src && !src.startsWith("unavailable")
    ? ` Rents are Tenancy Services bond data for houses in ${rentArea(s, srcProduct)}${period ? `, ${period}` : ""}.`
    : ` No reliable Tenancy Services rent figure for ${rentArea(s, srcProduct)} yet.`;
  const nc = listJoin(notCounted);
  const numbers = `<section class="page inner p3">
    ${header(s)}
    ${title(COPY.numbersKicker, b.surplus != null && b.surplus < 0 ? COPY.numbersTitleShort : COPY.numbersTitle)}
    <div class="cards2 ${shown.length === 1 ? "one" : ""}">${shown.map(card).join("")}</div>
    ${table}
    <div class="notyet white"><b>Not yet counted</b>${esc(nc.charAt(0).toUpperCase() + nc.slice(1))}. Your adviser and lender confirm the final figures.${esc(rentNote)}</div>
    ${footer(3)}
  </section>`;

  // ---------- 4 your property value ----------
  const term = Number(settings.term_years);
  const yearsShown = [5, 10, 20, term].filter((y, i, a) => y <= term && a.indexOf(y) === i);
  const barColour = (i: number, last: boolean) => (last ? "#1F4D3A" : i >= 2 ? "#5E9A78" : "#9CC2AA");
  const eqRows = yearsShown.map((y, i) => {
    const last = y === term;
    const paid = last ? b.allIn : b.paidDown[y as 5 | 10 | 20 | 30] ?? 0;
    const pct = Math.max(1, Math.min(100, (paid / b.allIn) * 100));
    return `<div style="color:#4A5A52">${y} years</div><div class="tr"><div class="fl" style="width:${pct.toFixed(1)}%;background:${barColour(i, last)}"></div></div><div style="text-align:right;font-weight:${last ? 800 : 700};${last ? "color:#1F4D3A" : ""}">${nzd(last ? b.allIn : round1000(paid))}</div>`;
  }).join("");
  const value = `<section class="page inner">
    ${header(s)}
    ${title(COPY.valueKicker, COPY.valueTitle)}
    <div class="cards2">
      <div class="vc" style="background:#1F4D3A;color:#F7F4EE"><div style="font-size:14px;opacity:.85">What your property becomes</div><div style="font-size:44px;font-weight:800;letter-spacing:-1.2px;line-height:1.05;margin-top:6px">Home + income</div><div style="font-size:14px;line-height:1.5;margin-top:8px">${esc(COPY.valueBecomes)}</div></div>
      <div class="vc" style="background:#F2694B;color:#14231C"><div style="font-size:14px">Paid by you to get it</div><div style="font-size:50px;font-weight:800;letter-spacing:-1.5px;margin-top:6px">$0</div><div style="font-size:14px;line-height:1.5;margin-top:6px">${esc(COPY.valueZero)}</div></div>
    </div>
    <div class="eq white">
      <div><div style="font-size:20px;font-weight:800;color:#1F4D3A">Your equity grows every week the tenant pays rent</div>
      <div style="font-size:14px;color:#4A5A52;margin-top:4px">Loan paid down by the rent, ${beds(best)}-bed, ${settings.rate}% over ${term} years</div></div>
      <div class="grid">${eqRows}</div>
      <div style="font-size:14px;line-height:1.5;color:#2E3B35">By year ${term} the flat is fully yours, debt-free. Any rise in its value along the way is yours too.</div>
    </div>
    <div class="cards3">${COPY.valuePoints.map(([h, t]) => `<div><b>${esc(h)}</b>${esc(t)}</div>`).join("")}</div>
    ${footer(4, " Not a valuation.")}
  </section>`;

  // ---------- 5 how it works ----------
  const pick = options.length === 2 ? "you pick the 3-bed or 2-bed" : `you confirm the ${beds(best)}-bed`;
  const steps: [string, string][] = [
    ["Free site check", `A designer visits, confirms the spot, access and connections, and ${pick}.`],
    ["Finance approved", "Our lending partners fund the full cost against your property. Nothing to pay upfront."],
    [crane ? "Built off site, craned in" : "Built off site, trucked in", "Your home is built in the factory by licensed builders, delivered, placed and connected. We notify council for you."],
    ["Tenant in, rent starts", "The rent covers the repayments. Family can live there instead if you prefer."],
  ];
  const qr = await qrSvg(siteUrl(s.site_id), 124);
  const phone = (settings.contact_phone ?? "").trim();
  const stepsPage = `<section class="page">
    <div class="inner" style="display:flex;flex-direction:column;padding-bottom:0">
      ${header(s)}
      ${title(COPY.stepsKicker, COPY.stepsTitle)}
      <div class="steps">${steps.map(([h, t], i) => `<div class="step white"><div class="n ${i === 3 ? "c" : ""}">${i + 1}</div><div><h3>${esc(h)}</h3><p>${esc(t)}</p></div></div>`).join("")}</div>
      <div class="cards3">${COPY.faq.map(([h, t]) => `<div><b>${esc(h)}</b>${esc(t)}</div>`).join("")}</div>
    </div>
    <div class="cta">
      <div class="qr">${qr}</div>
      <div style="display:flex;flex-direction:column;gap:10px">
        <div class="t">${esc(COPY.ctaTitle)}</div>
        <div class="p">Scan to see your plan online and pick a time.${phone ? ` Or call ${esc(phone)}.` : ""}</div>
        <div class="s">${esc(COPY.ctaSmall)}</div>
      </div>
    </div>
    <div class="foot5"><div>${esc(DISCLAIMER)}</div><div>5 / 5</div></div>
  </section>`;

  return htmlDoc(`Offer · ${addr}`, PAGE_CSS, cover + site + numbers + value + stepsPage);
}
