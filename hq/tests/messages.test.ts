import { describe, expect, it, vi } from "vitest";
import { DEFAULT_TEMPLATES, emailHtml, render, renderHomeowner, senderComplete, senderLine, visitWhen } from "../lib/messages";
import { clickSend, e164, isNzMobile, messagesMode, postWebhook, sendEmail } from "../lib/providers";

const co = { company_legal_name: "Plus One Homes Limited", contact_phone: "09 555 1234" };

describe("templates", () => {
  it("fills placeholders and reports the ones with no value", () => {
    const r = render(DEFAULT_TEMPLATES.tpl_lead_alert_sms, { source: "QR code", name: "Mere", address: "14 Kauri St", phone: "021 111 2222", link: "https://x/l" });
    expect(r.text).toBe("New QR code lead: Mere, 14 Kauri St. Ph 021 111 2222. Best time:. https://x/l");
    expect(r.missing).toEqual(["best_time"]);
  });
  it("tidies empty values, keeps unknown placeholders visible, strips control characters", () => {
    expect(render("Hi {name} ,  call {closer_mobile} .", { name: "Aroha" }).text).toBe("Hi Aroha, call.");
    expect(render("Hi {nmae}", { name: "x" }).text).toBe("Hi {nmae}");
    expect(render("Hi {name}", { name: "A\u0007b" }).text).toBe("Hi A b");
    expect(render("", { name: "x" }).text).toBe("");
  });
  it("homeowner messages always carry the sender, once", () => {
    const withTag = renderHomeowner("Hi {name}. {sender}", { name: "Aroha" }, co);
    expect(withTag.text).toBe("Hi Aroha. Plus One Homes Limited, 09 555 1234");
    const without = renderHomeowner("Hi {name}, see you soon", { name: "Aroha" }, co);
    expect(without.text).toBe("Hi Aroha, see you soon Plus One Homes Limited, 09 555 1234");
    expect(renderHomeowner("Line one\nLine two", {}, {}).text).toBe("Line one\nLine two\n\nPlus One Homes");
    expect(renderHomeowner("", {}, co).text).toBe("");   // blank template = off
    expect(renderHomeowner("Hi {name}. {sender}", { name: "Aroha" }, co, { sms: true }).text).toBe("Plus One Homes Limited: Hi Aroha. Plus One Homes Limited, 09 555 1234");
    expect(renderHomeowner("Plus One Homes Limited here. Hi", {}, co, { sms: true }).text).toBe("Plus One Homes Limited here. Hi Plus One Homes Limited, 09 555 1234");
  });
  it("sender line and the contact check", () => {
    expect(senderLine({})).toBe("Plus One Homes");
    expect(senderLine({ website: "https://plusone.nz/" })).toBe("Plus One Homes, plusone.nz");
    expect(senderComplete({})).toBe(false);
    expect(senderComplete(co)).toBe(true);
  });
  it("visit confirmation renders date, time, closer and mobile in NZ time", () => {
    const w = visitWhen("2027-01-14T03:12:00Z");   // 4:12 pm NZDT
    expect(w).toEqual({ date: "Thu 14 Jan", time: "4:12 pm" });
    const r = renderHomeowner(DEFAULT_TEMPLATES.tpl_visit_confirm_sms, { name: "Aroha", address: "14 Kauri St", ...w, closer_first: "Hemi", closer_mobile: "021 555 0101" }, co);
    expect(r.text).toBe("Hi Aroha, your visit is booked for Thu 14 Jan at 4:12 pm at 14 Kauri St. Hemi will see you; mobile 021 555 0101. Plus One Homes Limited, 09 555 1234");
    expect(r.missing).toEqual([]);
  });
  it("email HTML escapes every value and links URLs", () => {
    const h = emailHtml("Hi <b>", "Name: <script>alert(1)</script> & co\n\nOpen https://x.nz/leads#a?b=1&c=2.", "Plus One <Homes>");
    expect(h).not.toContain("<script>");
    expect(h).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; co");
    expect(h).toContain('<a href="https://x.nz/leads#a?b=1&amp;c=2"');
    expect(h).toContain("<title>Hi &lt;b&gt;</title>");
    expect(h).toContain("Plus One &lt;Homes&gt;");
  });
});

describe("preview or live", () => {
  it("preview unless MESSAGES_LIVE=1 and the channel's keys are set; never echoes values", () => {
    expect(messagesMode({}).live).toBe(false);
    expect(messagesMode({ CLICKSEND_USERNAME: "u", CLICKSEND_API_KEY: "k", RESEND_API_KEY: "r", EMAIL_FROM: "a@b.nz" }).live).toBe(false);
    const sms = messagesMode({ MESSAGES_LIVE: "1", CLICKSEND_USERNAME: "u", CLICKSEND_API_KEY: "secret-k" });
    expect([sms.sms.live, sms.email.live]).toEqual([true, false]);
    expect(sms.email.missing).toEqual(["RESEND_API_KEY", "EMAIL_FROM"]);
    expect(JSON.stringify(sms)).not.toContain("secret-k");
    const all = messagesMode({ MESSAGES_LIVE: "1", CLICKSEND_USERNAME: "u", CLICKSEND_API_KEY: "k", RESEND_API_KEY: "r", EMAIL_FROM: "a@b.nz" });
    expect(all.sms.live && all.email.live && all.webhook.live).toBe(true);
    expect(messagesMode({ MESSAGES_LIVE: "true" }).live).toBe(false);
  });
});

describe("providers", () => {
  it("phone numbers", () => {
    expect(e164("021 123 4567")).toBe("+64211234567");
    expect(e164("+64 21 123 4567")).toBe("+64211234567");
    expect(e164("0064 27 123 4567")).toBe("+64271234567");
    expect(isNzMobile("027-123 4567")).toBe(true);
    expect(isNzMobile("09 836 1234")).toBe(false);
    expect(isNzMobile("12")).toBe(false);
  });
  it("ClickSend: one POST with Basic auth, E.164 number and sender", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ http_code: 200, response_code: "SUCCESS", data: { messages: [{ status: "SUCCESS", message_id: "M1" }] } })));
    const r = await clickSend.send("021 123 4567", "Hello", "msg-1", { CLICKSEND_USERNAME: "user", CLICKSEND_API_KEY: "key", SMS_FROM: "PlusOne" }, f as unknown as typeof fetch);
    expect(r).toEqual({ ok: true, id: "M1" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://rest.clicksend.com/v3/sms/send");
    expect((init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from("user:key").toString("base64")}`);
    expect(JSON.parse(String(init.body))).toEqual({ messages: [{ source: "plus-one-hq", body: "Hello", to: "+64211234567", from: "PlusOne", custom_string: "msg-1" }] });
  });
  it("ClickSend: a refused message is a failure with the provider's reason", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ response_code: "SUCCESS", data: { messages: [{ status: "INVALID_RECIPIENT" }] } })));
    const r = await clickSend.send("021 123 4567", "x", "r", { CLICKSEND_USERNAME: "u", CLICKSEND_API_KEY: "k" }, f as unknown as typeof fetch);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/INVALID_RECIPIENT/);
  });
  it("Resend: bearer key, from, idempotency key", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ id: "E1" })));
    const r = await sendEmail({ to: "a@b.nz", subject: "S", html: "<p>h</p>", text: "h", idempotencyKey: "hq-msg-1" }, { RESEND_API_KEY: "rk", EMAIL_FROM: "HQ <hq@x.nz>" }, f as unknown as typeof fetch);
    expect(r).toEqual({ ok: true, id: "E1" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers).toMatchObject({ authorization: "Bearer rk", "idempotency-key": "hq-msg-1" });
    expect(JSON.parse(String(init.body))).toEqual({ from: "HQ <hq@x.nz>", to: ["a@b.nz"], subject: "S", html: "<p>h</p>", text: "h" });
    const bad = await sendEmail({ to: "a@b.nz", subject: "S", html: "", text: "" }, {}, (async () => new Response(JSON.stringify({ message: "domain not verified" }), { status: 403 })) as unknown as typeof fetch);
    expect(bad).toEqual({ ok: false, error: "Resend 403: domain not verified" });
  });
  it("webhook: https only, JSON body, optional secret header", async () => {
    const f = vi.fn(async () => new Response("ok"));
    const r = await postWebhook("https://hooks.example.nz/a", { lead_id: "1" }, { ALPHACALL_WEBHOOK_SECRET: "s3" }, f as unknown as typeof fetch);
    expect(r.ok).toBe(true);
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toMatchObject({ "content-type": "application/json", "x-webhook-secret": "s3" });
    expect(JSON.parse(String(init.body))).toEqual({ lead_id: "1" });
    expect((await postWebhook("http://x", {}, {}, f as unknown as typeof fetch)).ok).toBe(false);
  });
});
