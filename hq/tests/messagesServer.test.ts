/** Rendering each outbox message from DB rows (lib/messagesServer.ts build), with a fake Supabase client. */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("../lib/supabase/server", () => ({ supabaseService: () => null }));
vi.mock("../lib/session", () => ({ getSettings: async () => ({}) }));
import { build, type MessageRow } from "../lib/messagesServer";
import { DEFAULT_TEMPLATES } from "../lib/messages";
import { verifyOfferLink } from "../lib/offerLink";

const tables: Record<string, Record<string, unknown>[]> = {
  leads: [{ id: "L1", name: "Mere Tane", phone: "021 111 2222", email: "mere@example.nz", best_time: null, source: "qr", created_at: "2026-12-29T00:00:00Z", site_id: "S1", sites: { address: "47 View Road Henderson Auckland 0612" } }],
  profiles: [{ id: "C1", name: "Aroha Smith", phone: "021 555 0101", email: "aroha@x.nz" }],
  visits: [{ id: "V1", scheduled_at: "2027-03-04T03:30:00Z", outcome: null, closer_id: "C1" }],
  sites: [{ site_id: "S1", address: "47 View Road Henderson Auckland 0612" }],
};
const svc = {
  from: (t: string) => {
    let rows = tables[t] ?? [];
    const q = { select: () => q, eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v || (k === "site_id" && r.site_id === v)); return q; },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }) };
    return q;
  },
  auth: { admin: { getUserById: async () => ({ data: { user: { email: "fallback@x.nz" } } }) } },
} as never;
const settings = { ...DEFAULT_TEMPLATES, company_legal_name: "Plus One Homes Limited", contact_phone: "09 555 1234", offer_link_days: 30, website: "" } as never;
const row = (p: Partial<MessageRow>): MessageRow => ({ id: "m1", event_key: "k", kind: "lead_alert", channel: "sms", recipient_type: "closer", recipient_id: "C1", to_address: null,
  template: null, status: "sending", attempts: 1, lead_id: "L1", visit_id: null, site_id: "S1", closer_id: "C1", meta: {}, created_at: "", ...p });
const env = { OFFER_LINK_SECRET: "t" };

describe("outbox rendering", () => {
  it("lead alert text to the closer, with the closer-app link", async () => {
    const r = await build(svc, row({}), settings, "https://hq.example", env);
    expect(r.to).toBe("021 555 0101");
    expect(r.body).toBe("New QR code lead: Mere Tane, 47 View Road Henderson. Ph 021 111 2222. Best time: not given. https://hq.example/closer/leads#L1");
  });
  it("lead alert email to an admin links to /leads", async () => {
    const r = await build(svc, row({ channel: "email", recipient_type: "admin" }), settings, "https://hq.example", env);
    expect(r.to).toBe("aroha@x.nz");
    expect(r.subject).toBe("New lead: Mere Tane, 47 View Road Henderson");
    expect(r.body).toContain("Open the lead: https://hq.example/leads#L1");
    expect(r.html).toContain('href="https://hq.example/leads#L1"');
  });
  it("visit confirmation to the homeowner: NZ date/time, closer and sender", async () => {
    const r = await build(svc, row({ kind: "visit_confirm", recipient_type: "homeowner", recipient_id: null, to_address: "021 111 2222", visit_id: "V1", meta: { scheduled_at: "2027-03-04T03:30:00Z" } }), settings, "https://hq.example", env);
    expect(r.body).toBe("Plus One Homes Limited: Hi Mere, your visit is booked for Thu 4 Mar at 4:30 pm at 47 View Road Henderson. Aroha will see you; mobile 021 555 0101. Plus One Homes Limited, 09 555 1234");
  });
  it("a moved visit cancels the old message", async () => {
    await expect(build(svc, row({ kind: "visit_reminder", recipient_type: "homeowner", to_address: "021 111 2222", visit_id: "V1", meta: { scheduled_at: "2027-03-05T03:30:00Z" } }), settings, "", env))
      .rejects.toMatchObject({ status: "cancelled", message: "Visit was moved" });
  });
  it("offer text carries the QR link and a signed PDF link", async () => {
    const r = await build(svc, row({ kind: "offer", recipient_type: "homeowner", to_address: "021 111 2222", lead_id: null, meta: { name: "Mere" } }), settings, "https://hq.example", env);
    expect(r.body).toMatch(/^Plus One Homes Limited: Hi Mere, here's your granny flat offer for 47 View Road Henderson: https:\/\/hq\.example\/o\/S1 PDF: https:\/\/hq\.example\/api\/public\/offer\/\S+ Questions\? Aroha 021 555 0101\. Plus One Homes Limited, 09 555 1234\. Reply STOP to opt out$/);
    const token = r.body.match(/offer\/(\S+)/)![1];
    expect(verifyOfferLink(token, env)).toMatchObject({ ok: true, siteId: "S1" });
  });
  it("AlphaCall webhook payload", async () => {
    const r = await build(svc, row({ kind: "webhook", channel: "webhook", recipient_type: "webhook", to_address: "https://hooks.example.nz/a" }), settings, "https://hq.example", env);
    expect(r.webhook).toEqual({ lead_id: "L1", name: "Mere Tane", phone: "021 111 2222", address: "47 View Road Henderson", best_time: null, source: "qr", created_at: "2026-12-29T00:00:00Z", link: "https://hq.example/leads#L1" });
  });
  it("a landline is never texted", async () => {
    await expect(build(svc, row({ kind: "visit_confirm", recipient_type: "homeowner", to_address: "09 836 1234", visit_id: "V1", meta: {} }), settings, "", env)).rejects.toMatchObject({ status: "skipped" });
  });
});
