/**
 * Lender pack (HTML, A4, offer-pack style): 1 deal summary with the customer's details, 2 site plan, 3 cost breakdown,
 * then the signed agreement (the uploaded file, added by lib/lenderPack.ts), or a page saying it isn't uploaded yet.
 *
 * Customer details come ONLY from the deal's lead (name / phone / email as the customer gave them). Nothing from LINZ
 * title data (owners, legal description, title type) is passed in or printed; every page footer says so.
 */
import { costBreakdown, nzd, productLabel, productNumbers, type Product } from "../finance";
import { sitePlanSvg } from "./sitePlan";
import { companyDetails, companyLine, displayAddress, esc, footprintDims, htmlDoc, logo, productArea, streetName, watercareLabel, weekMonth, type OfferSite } from "./common";
import type { Settings } from "../types";
import { DEAL_STAGE_LABEL } from "../types";

export const CUSTOMER_NOTE = "Customer details as provided by the customer.";

export interface LenderPackDeal {
  id: string; product: string; stage: string; supplier: string | null; lender: string | null; all_in_cost: number | null;
  signed_at: string | null; cooling_off_until: string | null;
}
export interface LenderPackCustomer { name: string | null; phone: string | null; email: string | null }
export interface LenderPackLender { name: string; contact_name?: string | null; email?: string | null; phone?: string | null }
export interface LenderPackData {
  deal: LenderPackDeal;
  site: OfferSite;
  /** from the deal's lead only (null when the deal has no lead) */
  customer: LenderPackCustomer | null;
  closer: { name: string | null; phone: string | null } | null;
  lender: LenderPackLender | null;
  agreement: { name: string | null; uploaded_at: string | null; pages: number } | null;
  generatedAt?: Date;
}

const PAGE_CSS = `
@page{size:A4;margin:0}
html,body{background:#F7F4EE}
.page{width:210mm;height:297mm;display:flex;flex-direction:column;background:#F7F4EE;color:#14231C;padding:44px 60px 34px;gap:22px}
.hdr{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#4A5A52;gap:24px}
.hdr .brand{font-weight:800;color:#1F4D3A;white-space:nowrap}
.hdr .ad{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kick{font-size:15px;font-weight:600;color:#B8432A}
h1{font-size:40px;line-height:1.08;font-weight:800;letter-spacing:-1px;color:#1F4D3A}
h2{font-size:30px;line-height:1.1;font-weight:800;letter-spacing:-.6px;color:#1F4D3A}
h3{font-size:16px;font-weight:800;color:#1F4D3A;margin-bottom:10px}
.lede{font-size:14px;line-height:1.55;color:#2E3B35;max-width:620px}
.box{background:#fff;border:1px solid #E2DCD0;border-radius:16px;padding:18px 22px}
.box.green{background:#1F4D3A;border-color:#1F4D3A;color:#F7F4EE}
.box.green h3{color:#F7F4EE}
.two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
.kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 18px;font-size:13.5px}
.kv>span:nth-child(odd){color:#4A5A52}
.box.green .kv>span:nth-child(odd){color:#CFE3D8}
.kv>span:nth-child(even){font-weight:700;text-align:right;overflow-wrap:anywhere}
.big{font-size:34px;font-weight:800;letter-spacing:-1px}
.toc{font-size:13px;line-height:1.9;color:#2E3B35}
.toc b{color:#1F4D3A}
.planbox svg{display:block;width:100%;height:auto}
.facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 32px;font-size:14px}
.facts>div{display:flex;justify-content:space-between;gap:12px;border-bottom:1px solid #E2DCD0;padding-bottom:8px}
.facts>div>span:first-child{color:#4A5A52}
.facts>div>span:last-child{font-weight:700;text-align:right}
.detail{width:100%;border-collapse:collapse;font-size:14px}
.detail th{padding:7px 0;font-weight:600;color:#4A5A52;text-align:right;border-bottom:2px solid #1F4D3A}
.detail th:first-child{text-align:left}
.detail td{padding:8px 0;border-bottom:1px solid #E2DCD0;text-align:right;font-weight:700;white-space:nowrap}
.detail td:first-child{text-align:left;font-weight:400;white-space:normal}
.detail .sm{display:block;font-size:11px;color:#7D8A83;line-height:1.35}
.detail tr.tot td{font-weight:800;border-top:1.5px solid #14231C}
.note{font-size:11.5px;line-height:1.5;color:#4A5A52}
.warn{background:#FDE6DF;border:1px solid #F2694B;border-radius:14px;padding:14px 18px;font-size:13px;color:#7A2D1C}
.foot{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;font-size:11px;color:#4A5A52;gap:24px;border-top:1px solid #E2DCD0;padding-top:10px}
.foot b{color:#14231C}
`;

const date = (v: string | null | undefined, long = false) => (v ? new Date(v.length === 10 ? `${v}T12:00:00Z` : v).toLocaleDateString("en-NZ", {
  timeZone: v.length === 10 ? "UTC" : "Pacific/Auckland", day: "numeric", month: long ? "long" : "short", year: "numeric" }) : "—");
const dash = (v: unknown) => (v == null || String(v).trim() === "" ? "—" : String(v).trim());
const kv = (rows: [string, string][]) => `<div class="kv">${rows.map(([k, v]) => `<span>${esc(k)}</span><span>${esc(v)}</span>`).join("")}</div>`;

/** Total pages of the finished PDF: 3 pack pages + the agreement's pages (or 1 "not uploaded" page). */
export function packPageCount(d: Pick<LenderPackData, "agreement">): number {
  return 3 + (d.agreement && d.agreement.pages > 0 ? d.agreement.pages : 1);
}
export const dealRef = (id: string) => `PO-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;

export function lenderPackHtml(d: LenderPackData, settings: Settings): string {
  const s = d.site;
  const product: Product = d.deal.product === "2bed" ? "2bed" : "3bed";
  const addr = displayAddress(s);
  const total = packPageCount(d);
  const co = companyLine(settings);
  const gen = d.generatedAt ?? new Date();
  const ref = dealRef(d.deal.id);
  const header = `<div class="hdr"><div class="brand">Plus One Homes · Lender pack</div><div class="ad">${esc(addr)} · ${esc(ref)}</div></div>`;
  const footer = (n: number) => `<div class="foot"><div><b>${esc(CUSTOMER_NOTE)}</b> Not taken from title records.${co ? `<div>${esc(co)}</div>` : ""}</div><div style="white-space:nowrap">${n} / ${total}</div></div>`;
  const label = productLabel(product, settings);
  const n = productNumbers(s, product, settings);
  const crane = (product === "3bed" ? s.crane_needed_3bed : s.crane_needed_2bed) === true;
  const c = costBreakdown(product, crane, settings, s.ipa === true, s.watercare_services ?? "both");
  const agreed = d.deal.all_in_cost == null ? null : Number(d.deal.all_in_cost);
  const lenderName = d.lender?.name ?? d.deal.lender;
  const cust = d.customer;

  const company = companyDetails(settings).filter(([k]) => ["Company", "Company number", "Phone", "Email", "Website"].includes(k));
  const prepared: [string, string][] = [...(company.some(([k]) => k === "Company") ? [] : [["Company", "Plus One Homes"] as [string, string]]), ...company,
    ...(d.closer?.name ? [["Sales contact", [d.closer.name, d.closer.phone].filter(Boolean).join(" · ")] as [string, string]] : [])];
  // ---------- 1 summary ----------
  const cover = `<section class="page">
    <div style="display:flex;justify-content:space-between;align-items:center">${logo({ size: 20 })}<div style="font-size:12px;color:#4A5A52">Prepared ${esc(date(gen.toISOString(), true))}</div></div>
    <div style="display:flex;flex-direction:column;gap:10px;margin-top:18px">
      <div class="kick">Lender pack · ${esc(ref)}</div>
      <h1>${esc(addr)}</h1>
      <p class="lede">A ${esc(label)} granny flat${d.deal.supplier ? ` from ${esc(d.deal.supplier)}` : ""}, signed ${esc(date(d.deal.signed_at, true))}. This pack has the deal summary, the site plan, the cost breakdown and the signed agreement.</p>
    </div>
    <div class="two">
      <div class="box green"><h3>Deal</h3>${kv([
        ["Reference", ref], ["Stage", DEAL_STAGE_LABEL[d.deal.stage] ?? d.deal.stage], ["Signed", date(d.deal.signed_at)],
        ["Cooling-off ends", date(d.deal.cooling_off_until)], ["Product", label], ["Supplier", dash(d.deal.supplier)], ["Lender", dash(lenderName)],
      ])}
        <div style="margin-top:14px;font-size:13px;color:#CFE3D8">All-in cost on the deal</div><div class="big">${agreed == null ? "To confirm" : esc(nzd(agreed))}</div></div>
      <div class="box"><h3>Customer</h3>${cust ? kv([["Name", dash(cust.name)], ["Phone", dash(cust.phone)], ["Email", dash(cust.email)]]) : `<p class="note">No customer contact on this deal yet.</p>`}
        <p class="note" style="margin-top:10px">${esc(CUSTOMER_NOTE)}</p>
        <h3 style="margin-top:16px">Property</h3>${kv([["Address", addr], ["Section", `${Math.round(Number(s.site_m2) || 0).toLocaleString("en-NZ")} m²`]])}</div>
    </div>
    <div class="two">
      <div class="box"><h3>Prepared by</h3>${kv(prepared)}</div>
      <div class="box"><h3>In this pack</h3><div class="toc"><b>1</b> Deal summary<br><b>2</b> Site plan<br><b>3</b> Cost breakdown<br><b>4${total > 4 ? `–${total}` : ""}</b> Signed agreement${d.agreement ? "" : " (not uploaded yet)"}</div>
        ${d.lender ? `<div class="note" style="margin-top:8px">For ${esc([d.lender.contact_name, d.lender.name].filter(Boolean).join(", "))}</div>` : ""}</div>
    </div>
    ${footer(1)}
  </section>`;

  // ---------- 2 site plan ----------
  const dims = footprintDims(s, product);
  const plan = sitePlanSvg(s.plan, { product, width: 640, height: 400, mode: "offer", street: streetName(s),
    flatTitle: `New ${product === "3bed" ? "3" : "2"}-bed`, flatDetail: [dims, `${productArea(product, settings)} m²`].filter(Boolean).join(" · ") });
  const fact = (k: string, v: string) => `<div><span>${esc(k)}</span><span>${esc(v)}</span></div>`;
  const sitePage = `<section class="page">
    ${header}
    <div><div class="kick">Site plan</div><h2>Where the ${esc(label)} goes</h2></div>
    <div class="box planbox">${plan}</div>
    <div class="facts">
      ${fact("Section size", `${Math.round(Number(s.site_m2) || 0).toLocaleString("en-NZ")} m²`)}
      ${fact("Product", label)}
      ${fact("Footprint", dims ?? `${productArea(product, settings)} m²`)}
      ${fact("Delivery", crane ? "Crane lift (priced in)" : "Truck delivery")}
      ${fact("Council area", s.ipa ? "Investment Priority Area" : "Standard area")}
      ${fact("Watercare services", s.watercare_services === "water" ? "Water only" : s.watercare_services === "wastewater" ? "Wastewater only" : "Water and wastewater")}
    </div>
    <p class="note">Plan drawn from council and LINZ parcel maps with the 2 m setbacks; a designer confirms the exact position at the site check.</p>
    ${footer(2)}
  </section>`;

  // ---------- 3 costs ----------
  const row = (k: string, v: number | null, cls = "", sm = "") => `<tr class="${cls}"><td>${esc(k)}${sm ? `<span class="sm">${esc(sm)}</span>` : ""}</td><td>${v == null ? "—" : esc(nzd(v))}</td></tr>`;
  const diff = agreed != null ? Math.round(agreed - c.total) : null;
  const loan = agreed ?? c.total;
  const repay = n.repayment * (c.total > 0 ? loan / c.total : 1);
  const costs = `<section class="page">
    ${header}
    <div><div class="kick">Cost breakdown</div><h2>${agreed == null ? esc(nzd(c.total)) : esc(nzd(agreed))} all-in, nothing upfront from the customer</h2></div>
    <div class="box"><table class="detail">
      <thead><tr><th>${esc(label)}</th><th>Amount</th></tr></thead>
      <tbody>
        ${row(`Granny flat${d.deal.supplier ? ` (${d.deal.supplier})` : ""}`, c.unit)}
        ${row("Site works", c.site, "", "Foundations, services and connections")}
        ${c.crane ? row("Crane", c.crane) : ""}
        ${row("PIM (council project information memorandum)", c.pim)}
        ${row("Council development contribution", c.dc, "", `${c.hueFactor} HUE × ${nzd(c.dcPerHue)}${s.ipa ? " (Investment Priority Area)" : ""}`)}
        ${row(watercareLabel(s, c), c.igc)}
        ${row("All-in cost at today's prices", c.total, "tot")}
        ${agreed != null ? row("All-in cost on the deal", agreed, "tot", diff ? `${diff > 0 ? "+" : "−"}${nzd(Math.abs(diff))} against today's prices` : "Matches today's prices") : ""}
      </tbody></table></div>
    <div class="two">
      <div class="box"><h3>Finance (indicative)</h3>${kv([["Amount to fund", nzd(loan)], ["Rate and term", `${settings.rate}% over ${settings.term_years} years`], ["Weekly repayment", weekMonth(repay).wk]])}</div>
      <div class="box"><h3>Rent (indicative)</h3>${kv([["Likely rent", n.rent == null ? "To confirm" : weekMonth(n.rent).wk], ["Left after repayments", n.rent == null ? "—" : weekMonth(n.rent - repay, true).wk]])}
        <p class="note" style="margin-top:8px">Tenancy Services bond median for the area${Number(settings.rent_factor_pct ?? 100) !== 100 ? `, at ${Number(settings.rent_factor_pct)}% of the house median` : ""}.</p></div>
    </div>
    <p class="note">Prices from current Settings (supplier price, site costs, council and Watercare charges). Indicative, subject to lender approval and the site check.</p>
    ${footer(3)}
  </section>`;

  // ---------- 4 agreement placeholder (only when none uploaded) ----------
  const missing = d.agreement ? "" : `<section class="page">
    ${header}
    <div><div class="kick">Signed agreement</div><h2>Not uploaded yet</h2></div>
    <div class="warn">The signed customer agreement hasn't been uploaded to this deal. Upload it on the deal page and download the pack again.</div>
    ${footer(4)}
  </section>`;

  return htmlDoc(`Lender pack · ${addr}`, PAGE_CSS, cover + sitePage + costs + missing);
}
