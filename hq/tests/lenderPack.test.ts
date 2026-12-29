/** Lender pack: HTML pages (plan, costs, customer details only from the lead, footer note, no title data), PDF assembly,
 * upload and send checks, the email attachment request, and the outbox rendering of lender / stuck-deal emails. */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("../lib/supabase/server", () => ({ supabaseService: () => null }));
vi.mock("../lib/session", () => ({ getSettings: async () => ({}) }));
import { PDFDocument } from "pdf-lib";
import { CUSTOMER_NOTE, dealRef, lenderPackHtml, packPageCount, type LenderPackData } from "../lib/templates/lenderPack";
import { agreementPath, checkAgreementFile, checkLenderSend, packFileName, sniffType } from "../lib/lenderPack";
import { agreementAsPdf, assemblePack } from "../lib/lenderPackPdf";
import { sendEmail } from "../lib/providers";
import { build, type MessageRow } from "../lib/messagesServer";
import { DEFAULT_TEMPLATES, render } from "../lib/messages";
import type { Settings } from "../lib/types";

const settings = { rate: 8, term_years: 30, crane_cost: 4000, price_3bed: 200000, site_costs_3bed: 45000, price_2bed: 160000, site_costs_2bed: 30000, our_fee: 15000,
  gfa_3bed: 65, gfa_2bed: 55, small_unit_max_m2: 65, dc_per_hue_normal: 20400, dc_per_hue_ipa: 49000, hue_factor_small: 0.6, hue_factor_large: 0.8, igc_small: 19565.64, igc_large: 29348.46,
  igc_single_service_share: 0.5, pim_fee: 537, run_rates_week: 20, run_insurance_week: 25, run_maintenance_week: 35, letting_fee_pct: 0, vacancy_weeks: 2, rent_factor_pct: 100,
  company_legal_name: "Plus One Homes Limited", company_number: "1234567", contact_phone: "09 555 0123", contact_email: "hello@plusone.example", website: "https://plusone.example" } as unknown as Settings;

// a site row with title data on it, as the sites table has: none of it may reach the pack
const site = {
  site_id: "S1", address: "47 View Road Henderson Auckland 0612", suburb: "Henderson", site_m2: 812, sa2: "Henderson North",
  fits_3bed: true, fits_2bed: true, crane_needed_3bed: false, crane_needed_2bed: true, rent_3bed_median: 700, rent_2bed_median: 600,
  rent_3bed_source: null, rent_2bed_source: null, ipa: false, watercare_services: "both", footprint_3bed: "6.0x10.8", plan: null,
  legal_description: "Lot 3 DP 45678", title_type: "Freehold", owners: "JOHN TITLEHOLDER", title_no: "NA123/45",
};
const data = (p: Partial<LenderPackData> = {}): LenderPackData => ({
  deal: { id: "0a1b2c3d-1111-4222-8333-444455556666", product: "3bed", stage: "finance_submitted", supplier: "Kiwi Modular", lender: null, all_in_cost: 290000,
    signed_at: "2026-12-01T02:00:00Z", cooling_off_until: "2026-12-08" },
  site: site as never,
  customer: { name: "Mere <Tane>", phone: "021 111 2222", email: "mere@example.nz" },
  closer: { name: "Aroha Smith", phone: "021 555 0101" },
  lender: { name: "Kiwi Lending", contact_name: "Sam Lee", email: "deals@kiwi.example" },
  agreement: { name: "signed.pdf", uploaded_at: "2026-12-02T00:00:00Z", pages: 2 },
  generatedAt: new Date("2026-12-29T00:00:00Z"),
  ...p,
});
const pages = (html: string) => html.split('<section class="page').slice(1);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ");

describe("lender pack pages", () => {
  it("summary, site plan and costs; agreement pages counted in the page numbers", () => {
    const html = lenderPackHtml(data(), settings);
    const p = pages(html);
    expect(p).toHaveLength(3);
    expect(packPageCount(data())).toBe(5);
    expect(p[0]).toContain("1 / 5");
    expect(p[2]).toContain("3 / 5");
    expect(text(p[0])).toContain("47 View Road, Henderson");
    expect(text(p[0])).toContain(dealRef(data().deal.id));
    expect(text(p[0])).toContain("Finance submitted");
    expect(text(p[0])).toContain("Kiwi Modular");
    expect(text(p[0])).toContain("Kiwi Lending");
    expect(text(p[0])).toContain("$290,000");
    // site plan: the drawing (placeholder without a plan) and the facts
    expect(p[1]).toContain("<svg");
    expect(text(p[1])).toContain("6.0 × 10.8 m");
    expect(text(p[1])).toContain("812 m²");
    // cost breakdown at Settings prices: 200,000 + 45,000 + 537 + 0.6 × 20,400 + 19,565.64 = 277,342.64
    const c = text(p[2]);
    for (const v of ["$200,000", "$45,000", "$537", "$12,240", "$19,566", "$277,343", "$290,000", "+$12,657 against today's prices", "8% over 30 years"]) expect(c).toContain(v);
  });
  it("customer details only as given on the lead (escaped), with the note on every page; no title data anywhere", () => {
    const html = lenderPackHtml(data(), settings);
    for (const pg of pages(html)) expect(pg).toContain(CUSTOMER_NOTE);
    expect(html).toContain("Mere &lt;Tane&gt;");
    expect(html).not.toContain("<Tane>");
    expect(text(html)).toContain("021 111 2222");
    expect(text(html)).toContain("mere@example.nz");
    for (const t of ["Lot 3 DP 45678", "JOHN TITLEHOLDER", "NA123/45", "Freehold"]) expect(html).not.toContain(t);
    const none = lenderPackHtml(data({ customer: null }), settings);
    expect(text(none)).toContain("No customer contact on this deal yet.");
    expect(none).not.toContain("Mere");
  });
  it("without an uploaded agreement: a 4th page says so", () => {
    const p = pages(lenderPackHtml(data({ agreement: null }), settings));
    expect(p).toHaveLength(4);
    expect(text(p[3])).toContain("Not uploaded yet");
    expect(p[3]).toContain("4 / 4");
  });
});

const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
async function pdfOf(n: number): Promise<Uint8Array> { const d = await PDFDocument.create(); for (let i = 0; i < n; i++) d.addPage([595, 842]); return d.save(); }

describe("PDF assembly", () => {
  it("appends a PDF agreement page by page, stamped", async () => {
    const out = await PDFDocument.load(await assemblePack(await pdfOf(3), await pdfOf(2), "Lender pack 47 View Road, Henderson"));
    expect(out.getPageCount()).toBe(5);
    expect(out.getTitle()).toBe("Lender pack 47 View Road, Henderson");
  });
  it("puts an image agreement on an A4 page; refuses anything else", async () => {
    expect((await agreementAsPdf(PNG)).getPageCount()).toBe(1);
    expect((await PDFDocument.load(await assemblePack(await pdfOf(3), PNG, "x"))).getPageCount()).toBe(4);
    expect((await PDFDocument.load(await assemblePack(await pdfOf(4), null, "x"))).getPageCount()).toBe(4);
    await expect(agreementAsPdf(new TextEncoder().encode("MZ not a pdf"))).rejects.toThrow(/isn't a PDF/);
  });
  it("names the file from the address", () => {
    expect(packFileName("47 View Road, Henderson")).toBe("Plus One lender pack - 47 View Road Henderson.pdf");
  });
});

describe("upload and send checks", () => {
  it("knows files by their first bytes", () => {
    expect(sniffType(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffType(PNG)).toBe("image/png");
    expect(sniffType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffType(new TextEncoder().encode("<html>"))).toBeNull();
  });
  it("PDF / JPG / PNG up to 10 MB, stored under the deal's folder", () => {
    expect(checkAgreementFile({ name: "a.pdf", size: 1000, type: "application/pdf" })).toEqual({ ok: true, ext: "pdf" });
    expect(checkAgreementFile({ name: "a.jpeg", size: 1000, type: "image/jpeg" })).toEqual({ ok: true, ext: "jpg" });
    expect(checkAgreementFile({ name: "a.docx", size: 1000, type: "application/msword" })).toMatchObject({ ok: false });
    expect(checkAgreementFile({ name: "a.pdf", size: 11 * 1048576, type: "application/pdf" })).toMatchObject({ ok: false, error: expect.stringMatching(/limit is 10 MB/) });
    expect(checkAgreementFile({ name: "a.pdf", size: 0, type: "application/pdf" })).toMatchObject({ ok: false });
    expect(agreementPath("D1", "pdf", 123)).toBe("D1/agreement-123.pdf");
  });
  it("email to lender needs a lender, subject, message and request id", () => {
    const ok = { lender_id: "11111111-2222-4333-8444-555555555555", subject: "Pack\r\nBcc: x", body: "Hi", client_id: "11111111-2222-4333-8444-666666666666" };
    expect(checkLenderSend(ok)).toMatchObject({ ok: true, value: { subject: "Pack Bcc: x" } });   // no header injection
    expect(checkLenderSend({ ...ok, lender_id: "" })).toMatchObject({ ok: false, error: "Choose a lender." });
    expect(checkLenderSend({ ...ok, body: " " })).toMatchObject({ ok: false });
    expect(checkLenderSend({ ...ok, subject: "x".repeat(201) })).toMatchObject({ ok: false });
    expect(checkLenderSend({ ...ok, client_id: "x" })).toMatchObject({ ok: false });
  });
  it("the default lender email fills in from the deal", () => {
    const r = render(DEFAULT_TEMPLATES.tpl_lender_pack_email, { lender_contact: "Sam", customer: "Mere Tane", address: "47 View Road Henderson", product: "3-bed · 65 m²", supplier: "Kiwi Modular", sender: "Plus One Homes Limited, 09 555 0123" });
    expect(r.missing).toEqual([]);
    expect(r.text).toContain("Hi Sam,");
    expect(r.text).toContain("lender pack for Mere Tane at 47 View Road Henderson: 3-bed · 65 m² from Kiwi Modular.");
  });
});

describe("email attachments (Resend)", () => {
  it("sends the file base64-encoded with its name", async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify({ id: "re_1" }), { status: 200 }));
    const r = await sendEmail({ to: "deals@kiwi.example", subject: "Pack", html: "<p>h</p>", text: "h", idempotencyKey: "hq-msg-9",
      attachments: [{ filename: "Plus One lender pack - 47 View Road.pdf", content: new TextEncoder().encode("%PDF-1.7 test") }] },
      { RESEND_API_KEY: "rk", EMAIL_FROM: "HQ <hq@x.nz>" }, f as unknown as typeof fetch);
    expect(r).toEqual({ ok: true, id: "re_1" });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    const body = JSON.parse(String(init.body));
    expect(body.attachments).toEqual([{ filename: "Plus One lender pack - 47 View Road.pdf", content: Buffer.from("%PDF-1.7 test").toString("base64") }]);
    expect(body.to).toEqual(["deals@kiwi.example"]);
    expect((init.headers as Record<string, string>)["idempotency-key"]).toBe("hq-msg-9");
  });
  it("no attachments key when there are none", async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify({ id: "re_2" }), { status: 200 }));
    await sendEmail({ to: "a@b.nz", subject: "S", html: "", text: "t" }, { RESEND_API_KEY: "rk", EMAIL_FROM: "x@y.nz" }, f as unknown as typeof fetch);
    expect(JSON.parse(String(f.mock.calls[0][1].body))).not.toHaveProperty("attachments");
  });
});

describe("outbox: lender pack and stuck-deal emails", () => {
  const deals = [{ id: "D1", stage: "site_check", stage_entered_at: "2026-12-20T00:00:00Z", sites: { address: "47 View Road Henderson Auckland 0612" } }];
  const svc = {
    from: (t: string) => {
      let rows: Record<string, unknown>[] = t === "deals" ? deals : t === "profiles" ? [{ id: "A1", name: "Boss", phone: null, email: "boss@x.nz" }] : [];
      const q = { select: () => q, eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return q; }, maybeSingle: async () => ({ data: rows[0] ?? null, error: null }) };
      return q;
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "fallback@x.nz" } } }) } },
  } as never;
  const row = (p: Partial<MessageRow>): MessageRow => ({ id: "m1", event_key: "k", kind: "lender_pack", channel: "email", recipient_type: "lender", recipient_id: null,
    to_address: "deals@kiwi.example", template: null, status: "sending", attempts: 1, lead_id: null, visit_id: null, site_id: "S1", closer_id: null, meta: {}, created_at: "", ...p });
  it("lender pack: the subject and text the admin approved, to the lender, company footer", async () => {
    const r = await build(svc, row({ meta: { subject: "Lender pack: 47 View Road", body: "Hi Sam,\n\nAttached.", attachment_path: "D1/packs/x.pdf" } }), settings, "https://hq.example", {});
    expect(r).toMatchObject({ to: "deals@kiwi.example", subject: "Lender pack: 47 View Road", body: "Hi Sam,\n\nAttached." });
    expect(r.html).toContain("Plus One Homes Limited · Company no. 1234567");
    await expect(build(svc, row({ meta: {} }), settings, "", {})).rejects.toMatchObject({ status: "failed" });
    await expect(build(svc, row({ to_address: "nope", meta: { subject: "s", body: "b" } }), settings, "", {})).rejects.toMatchObject({ status: "failed" });
  });
  it("stuck deal: links to the deal and the board; cancelled once the deal has moved on", async () => {
    const m = row({ kind: "deal_stuck", recipient_type: "admin", recipient_id: "A1", to_address: "boss@x.nz", deal_id: "D1", meta: { stage: "site_check", days: 6, limit_days: 5 } });
    const r = await build(svc, m, settings, "https://hq.example", {});
    expect(r.to).toBe("boss@x.nz");
    expect(r.subject).toBe("Deal stuck: 47 View Road Henderson (Site check, 6 days)");
    expect(r.body).toContain("https://hq.example/deals/D1");
    expect(r.body).toContain("https://hq.example/deals/pipeline");
    await expect(build(svc, { ...m, meta: { stage: "approved", days: 11, limit_days: 10 } }, settings, "", {}))
      .rejects.toMatchObject({ status: "cancelled", message: "Deal has moved on to Site check" });
  });
});
