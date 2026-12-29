/**
 * Message providers behind one small interface, called with plain fetch (no SDKs):
 *   SMS   → ClickSend REST v3  POST https://rest.clicksend.com/v3/sms/send   (HTTP Basic CLICKSEND_USERNAME:CLICKSEND_API_KEY)
 *   Email → Resend             POST https://api.resend.com/emails            (Bearer RESEND_API_KEY, from EMAIL_FROM)
 *   Webhook (AlphaCall)        POST <Settings URL> JSON                     (optional header secret ALPHACALL_WEBHOOK_SECRET)
 * Swap SMS providers by writing another SmsProvider. Never logs or returns secret values.
 * Shared by the outbox (lib/messagesServer.ts) and the morning briefings (lib/briefingServer.ts).
 */
export type Env = Record<string, string | undefined>;
export interface SendResult { ok: boolean; id?: string; error?: string }
export interface SmsProvider { name: string; ready(env: Env): string[]; send(to: string, body: string, ref: string, env: Env, f?: typeof fetch): Promise<SendResult> }
/** An email attachment: Resend takes the file as base64 `content` with its `filename` (40 MB per email, after encoding). */
export interface EmailAttachment { filename: string; content: Uint8Array | Buffer }
export interface EmailMessage { to: string; subject: string; html: string; text: string; idempotencyKey?: string; replyTo?: string; attachments?: EmailAttachment[] }

/** "021 123 4567" / "+64 21 123 4567" → "+64211234567" (NZ numbers; anything already international is kept). */
export function e164(phone: string): string | null {
  const raw = String(phone ?? "").trim();
  const d = raw.replace(/\D/g, "");
  if (d.length < 7) return null;
  if (raw.startsWith("+")) return `+${d}`;
  if (d.startsWith("0064")) return `+64${d.slice(4)}`;
  if (d.startsWith("64") && d.length >= 10) return `+${d}`;
  if (d.startsWith("0")) return `+64${d.slice(1)}`;
  return `+64${d}`;
}
/** NZ mobile numbers start 02 (021, 022, 027, 029, 020…); landlines can't take a text. */
export function isNzMobile(phone: string | null | undefined): boolean {
  const e = e164(phone ?? "");
  return !!e && /^\+642\d{6,9}$/.test(e);
}
export const isEmail = (v: string | null | undefined) => /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(String(v ?? "").trim());

export const clickSend: SmsProvider = {
  name: "clicksend",
  ready: (env) => ["CLICKSEND_USERNAME", "CLICKSEND_API_KEY"].filter((k) => !env[k]?.trim()),
  async send(to, body, ref, env, f = fetch) {
    const num = e164(to);
    if (!num) return { ok: false, error: "Not a phone number" };
    const auth = Buffer.from(`${env.CLICKSEND_USERNAME}:${env.CLICKSEND_API_KEY}`).toString("base64");
    const msg: Record<string, string> = { source: "plus-one-hq", body, to: num, custom_string: ref.slice(0, 50) };
    if (env.SMS_FROM?.trim()) msg.from = env.SMS_FROM.trim();
    const r = await f("https://rest.clicksend.com/v3/sms/send", {
      method: "POST", headers: { authorization: `Basic ${auth}`, "content-type": "application/json" }, body: JSON.stringify({ messages: [msg] }),
    });
    const j = (await r.json().catch(() => ({}))) as { response_code?: string; response_msg?: string; data?: { messages?: { status?: string; message_id?: string }[] } };
    const m = j.data?.messages?.[0];
    if (!r.ok || j.response_code !== "SUCCESS" || m?.status !== "SUCCESS") {
      return { ok: false, error: `ClickSend ${r.status}: ${m?.status ?? j.response_code ?? ""} ${j.response_msg ?? ""}`.trim().slice(0, 500) };
    }
    return { ok: true, id: m.message_id };
  },
};

export const resendReady = (env: Env) => ["RESEND_API_KEY", "EMAIL_FROM"].filter((k) => !env[k]?.trim());
export async function sendEmail(m: EmailMessage, env: Env = process.env, f: typeof fetch = fetch): Promise<SendResult> {
  const headers: Record<string, string> = { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" };
  if (m.idempotencyKey) headers["idempotency-key"] = m.idempotencyKey;
  const body: Record<string, unknown> = { from: env.EMAIL_FROM, to: [m.to], subject: m.subject, html: m.html, text: m.text };
  if (m.replyTo) body.reply_to = m.replyTo;
  if (m.attachments?.length) body.attachments = m.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64") }));
  const r = await f("https://api.resend.com/emails", { method: "POST", headers, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
  if (!r.ok || !j.id) return { ok: false, error: `Resend ${r.status}: ${j.message ?? j.name ?? "no id returned"}`.slice(0, 500) };
  return { ok: true, id: j.id };
}

export async function postWebhook(url: string, payload: unknown, env: Env = process.env, f: typeof fetch = fetch): Promise<SendResult> {
  if (!/^https:\/\//i.test(url)) return { ok: false, error: "Webhook URL must start with https://" };
  const headers: Record<string, string> = { "content-type": "application/json", "user-agent": "plus-one-hq" };
  if (env.ALPHACALL_WEBHOOK_SECRET?.trim()) headers["x-webhook-secret"] = env.ALPHACALL_WEBHOOK_SECRET.trim();
  const r = await f(url, { method: "POST", headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(15000) });
  const text = await r.text().catch(() => "");
  return r.ok ? { ok: true, id: `HTTP ${r.status}` } : { ok: false, error: `Webhook HTTP ${r.status}: ${text.slice(0, 200)}` };
}

/** Preview or live per channel. Live needs MESSAGES_LIVE=1 and that channel's provider variables. */
export function messagesMode(env: Env): { live: boolean; sms: { live: boolean; missing: string[] }; email: { live: boolean; missing: string[] }; webhook: { live: boolean }; label: string } {
  const on = env.MESSAGES_LIVE === "1";
  const smsMissing = clickSend.ready(env), emailMissing = resendReady(env);
  const sms = { live: on && smsMissing.length === 0, missing: [...(on ? [] : ["MESSAGES_LIVE=1"]), ...smsMissing] };
  const email = { live: on && emailMissing.length === 0, missing: [...(on ? [] : ["MESSAGES_LIVE=1"]), ...emailMissing] };
  const live = sms.live || email.live;
  const label = !on ? "Preview: nothing is sent (MESSAGES_LIVE is not 1)"
    : sms.live && email.live ? "Live: texts and emails are sent"
    : `Partly live: ${sms.live ? "texts" : "emails"} are sent; ${sms.live ? "emails" : "texts"} are previews (needs ${(sms.live ? emailMissing : smsMissing).join(", ") || "nothing"})`;
  return { live, sms, email, webhook: { live: on }, label: email.live || sms.live || !on ? label : `Preview: provider variables missing (${[...smsMissing, ...emailMissing].join(", ")})` };
}
