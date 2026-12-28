/**
 * Customer agreement: the "how we're paid" and "not financial advice" clauses, with the company details from Settings.
 * Every company detail is optional: a blank one is left out (never a placeholder). Optional property address.
 */
import { nzd } from "../finance";
import type { Settings } from "../types";
import { companyDetails, companyLine, esc, htmlDoc, logo } from "./common";

const CSS = `
@page{size:A4;margin:0}
.doc{width:210mm;height:297mm;overflow:hidden;padding:48px 64px 40px;background:#fff;display:flex;flex-direction:column;gap:14px;font-size:13.5px;line-height:1.55;color:#14231C}
.doc h1{font-size:28px;font-weight:800;color:#1F4D3A;letter-spacing:-.5px}
.doc h2{font-size:16px;font-weight:800;color:#1F4D3A;margin-top:6px}
.doc p{margin:0}
.parties{display:grid;grid-template-columns:1fr 1fr;gap:18px;border:1px solid #E2DCD0;border-radius:12px;padding:16px 20px}
.parties b{display:block;color:#1F4D3A;margin-bottom:4px}
.kv{display:grid;grid-template-columns:130px 1fr;gap:2px 10px;font-size:12.5px}
.kv span:nth-child(odd){color:#4A5A52}
.sign{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:18px}
.sign div{border-top:1px solid #14231C;padding-top:6px;font-size:12px;color:#4A5A52}
.foot{margin-top:auto;font-size:11px;color:#7D8A83;border-top:1px solid #E2DCD0;padding-top:10px}
`;

export function agreementHtml(settings: Settings, opts: { propertyAddress?: string | null } = {}): string {
  const company = companyDetails(settings);
  const name = (settings.company_legal_name ?? "").trim() || "Plus One Homes";
  const fee = Number(settings.our_fee) > 0 ? `a fee of ${nzd(Number(settings.our_fee))}` : "a fee";
  const contact = [settings.contact_phone, settings.contact_email].map((v) => (v ?? "").trim()).filter(Boolean);
  const kv = (rows: [string, string][]) => `<div class="kv">${rows.map(([k, v]) => `<span>${esc(k)}</span><span>${esc(v)}</span>`).join("")}</div>`;
  const co = companyLine(settings);
  const body = `<section class="doc">
    <div>${logo({ size: 30 })}</div>
    <h1>Customer agreement</h1>
    <div class="parties">
      <div><b>Us</b>${company.length ? kv(company) : `<div>${esc(name)}</div>`}</div>
      <div><b>You</b>${kv([["Who", "The homeowner"], ...(opts.propertyAddress ? [["Property", opts.propertyAddress] as [string, string]] : [])])}</div>
    </div>
    <h2>How we're paid</h2>
    <p>${esc(name)} is paid ${esc(fee)} when your granny flat project goes ahead. The amount, and who pays it, is set out in your quote before you sign. We do not charge you anything for the site check, the offer or the site visit, and you pay nothing to us if the project does not go ahead.</p>
    <p>If a lender, builder or other partner pays us a commission or referral fee for your project, we will tell you who pays it and how much before you sign. Our team members may be paid a commission when a project they introduced goes ahead.</p>
    <h2>Not financial advice</h2>
    <p>The figures in your offer (costs, rent, repayments, running costs and what's left over each week) are estimates prepared from public data and our standard costs. They are not financial advice, a valuation or a lending decision, and they do not take your personal circumstances into account. Before you commit, talk to a lender and, if you wish, a financial adviser, an accountant or a lawyer. Your lender and adviser confirm the final figures.</p>
    <h2>Where the figures come from</h2>
    <p>Rent: Tenancy Services bond data (the median weekly rent for houses with the same number of bedrooms in your area), adjusted by our granny flat rent factor. Costs: the supplier price, site works, a crane where needed, the PIM fee, the Auckland Council development contribution and the Watercare Infrastructure Growth Charge. Typical running costs: extra rates, insurance, maintenance, any letting fee and an allowance for empty weeks.</p>
    ${contact.length ? `<h2>Questions</h2><p>Call or email us: ${esc(contact.join(" · "))}.</p>` : ""}
    <div class="sign"><div>Signed for ${esc(name)} · date</div><div>Signed by the homeowner · date</div></div>
    ${co ? `<div class="foot">${esc(co)}</div>` : ""}
  </section>`;
  return htmlDoc("Customer agreement", CSS, body);
}
