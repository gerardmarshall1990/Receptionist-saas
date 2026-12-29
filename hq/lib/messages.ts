/**
 * Message templates (editable in Settings → Messages) and how they're rendered. Pure functions, unit-tested.
 *
 * A template is plain text with {placeholders}. Unknown placeholders are left as typed (so a typo shows up in the
 * Messages log); a known placeholder with no value becomes "" and is reported in `missing`. A blank template turns
 * that message off. Homeowner messages always carry the sender's identity (NZ Unsolicited Electronic Messages Act):
 * if the template has no {sender}, the sender line is added at the end. Emails are built from the same text:
 * every value is HTML-escaped and links are made clickable.
 */
export const MESSAGE_KINDS = ["lead_alert", "visit_confirm", "visit_reminder", "offer", "webhook", "lender_pack", "deal_stuck"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
export const KIND_LABEL: Record<string, string> = {
  lead_alert: "New lead alert", visit_confirm: "Visit confirmation", visit_reminder: "Visit reminder", offer: "Offer", webhook: "AlphaCall webhook",
  lender_pack: "Lender pack", deal_stuck: "Deal stuck alert",
};

/** Settings columns holding each template (migration 22), with the defaults the migration seeds. */
export const TEMPLATE_FIELDS = {
  lead_alert: { sms: "tpl_lead_alert_sms", subject: "tpl_lead_alert_email_subject", email: "tpl_lead_alert_email" },
  visit_confirm: { sms: "tpl_visit_confirm_sms", subject: "tpl_visit_confirm_email_subject", email: "tpl_visit_confirm_email" },
  visit_reminder: { sms: "tpl_visit_reminder_sms", subject: "tpl_visit_reminder_email_subject", email: "tpl_visit_reminder_email" },
  offer: { sms: "tpl_offer_sms", subject: "tpl_offer_email_subject", email: "tpl_offer_email" },
} as const;
export type TemplateKind = keyof typeof TEMPLATE_FIELDS;

export const DEFAULT_TEMPLATES: Record<string, string> = {
  tpl_lead_alert_sms: "New {source} lead: {name}, {address}. Ph {phone}. Best time: {best_time}. {link}",
  tpl_lead_alert_email_subject: "New lead: {name}, {address}",
  tpl_lead_alert_email: "New {source} lead.\n\nName: {name}\nAddress: {address}\nPhone: {phone}\nEmail: {email}\nBest time: {best_time}\n\nOpen the lead: {link}",
  tpl_visit_confirm_sms: "Hi {name}, your visit is booked for {date} at {time} at {address}. {closer_first} will see you; mobile {closer_mobile}. {sender}",
  tpl_visit_confirm_email_subject: "Your visit on {date} at {time}",
  tpl_visit_confirm_email: "Hi {name},\n\nThanks for booking a visit about a granny flat at {address}.\n\nWhen: {date} at {time}\nWho: {closer_first}, mobile {closer_mobile}\n\nNeed to change the time? Call or text {closer_first} on {closer_mobile}.\n\n{sender}",
  tpl_visit_reminder_sms: "Reminder: {closer_first} visits you {date} at {time} at {address}. To change it call {closer_mobile}. {sender}",
  tpl_visit_reminder_email_subject: "Reminder: your visit {date} at {time}",
  tpl_visit_reminder_email: "Hi {name},\n\nA reminder that {closer_first} is visiting you on {date} at {time} at {address}.\n\nNeed to change the time? Call or text {closer_first} on {closer_mobile}.\n\n{sender}",
  tpl_offer_sms: "Hi {name}, here's your granny flat offer for {address}: {qr_link} PDF: {offer_link} Questions? {closer_first} {closer_mobile}. {sender}. Reply STOP to opt out",
  tpl_offer_email_subject: "Your granny flat offer for {address}",
  tpl_lender_pack_email_subject: "Lender pack: {address} ({product})",
  tpl_lender_pack_email: "Hi {lender_contact},\n\nPlease find attached the lender pack for {customer} at {address}: {product} from {supplier}.\n\nIt includes the site plan, the cost breakdown, the customer's contact details as they gave them to us, and the signed agreement.\n\nAny questions, reply to this email or call us.\n\n{sender}",
  tpl_offer_email: "Hi {name},\n\nAs promised, here's your granny flat offer for {address}.\n\nSee it online: {qr_link}\nDownload the PDF: {offer_link} (link works for {link_days} days)\n\nAny questions, call or text {closer_first} on {closer_mobile}.\n\n{sender}\n\nDon't want emails from us? Reply STOP and we won't email you again.",
};

export const PLACEHOLDERS = ["name", "address", "phone", "email", "best_time", "source", "link", "date", "time", "closer_first", "closer_mobile",
  "company", "sender", "qr_link", "offer_link", "link_days", "lender", "lender_contact", "customer", "product", "supplier"] as const;
export type Vars = Partial<Record<(typeof PLACEHOLDERS)[number], string | number | null | undefined>>;

export interface SenderSettings { company_legal_name?: string | null; contact_phone?: string | null; contact_email?: string | null; website?: string | null }
const t = (v: unknown) => String(v ?? "").trim();
/** Trading name for messages: the company name from Settings, else the brand. */
export const companyName = (s: SenderSettings) => t(s.company_legal_name) || "Plus One Homes";
/** "Plus One Homes Ltd, 09 123 4567" — who the message is from and how to reach them. */
export function senderLine(s: SenderSettings): string {
  const how = t(s.contact_phone) || t(s.contact_email) || t(s.website).replace(/^https?:\/\//, "").replace(/\/$/, "");
  return how ? `${companyName(s)}, ${how}` : companyName(s);
}
/** Homeowner messages need a way to contact the sender (UEMA): a phone, email or website in Settings. */
export const senderComplete = (s: SenderSettings) => !!(t(s.contact_phone) || t(s.contact_email) || t(s.website));

/** Fill {placeholders}. Values are cleaned of control characters; nothing is escaped (plain text). */
export function render(template: string | null | undefined, vars: Vars): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const known = new Set<string>(PLACEHOLDERS);
  const text = String(template ?? "").replace(/\{([a-z_]+)\}/g, (all, k: string) => {
    if (!known.has(k)) return all;
    const v = vars[k as keyof Vars];
    const s = v == null ? "" : String(v).replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, " ").trim();
    if (!s) missing.add(k);
    return s;
  });
  // tidy what an empty value leaves behind: "Ph . " → "Ph.", double spaces, space before punctuation
  const tidy = text.split("\n").map((l) => l.replace(/[ \t]{2,}/g, " ").replace(/ +([.,;:!?])/g, "$1").replace(/([.,;:])\1+/g, "$1").trimEnd()).join("\n").trim();
  return { text: tidy, missing: [...missing] };
}

/**
 * Render a homeowner message: the sender line is always in it. Texts also start with the company name (NZ carriers
 * via ClickSend: "identify the sender at the start of each message"); emails are identified by their From line.
 */
export function renderHomeowner(template: string | null | undefined, vars: Vars, s: SenderSettings, opts: { sms?: boolean } = {}): { text: string; missing: string[] } {
  const v = { ...vars, company: vars.company ?? companyName(s), sender: vars.sender ?? senderLine(s) };
  const r = render(template, v);
  if (!r.text) return r;
  const sender = String(v.sender);
  if (!r.text.includes(sender)) r.text = `${r.text}${r.text.includes("\n") ? "\n\n" : " "}${sender}`;
  const name = companyName(s);
  if (opts.sms && !r.text.startsWith(name)) r.text = `${name}: ${r.text}`;
  return r;
}

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const C = { green: "#1F4D3A", ivory: "#F7F4EE", ink: "#14231C", ink2: "#4A5A52", line: "#E2DCD0" };
/** Plain text → a simple branded HTML email (escaped; http(s) links clickable). */
export function emailHtml(subject: string, text: string, footer: string): string {
  const body = esc(text).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, (u) => `<a href="${u}" style="color:${C.green};font-weight:700">${u}</a>`)
    .split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px;line-height:1.5">${p.replace(/\n/g, "<br>")}</p>`).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;background:${C.ivory};font-family:'Plus Jakarta Sans',Inter,Arial,sans-serif;color:${C.ink};font-size:15px">
<div style="max-width:560px;margin:0 auto;padding:20px 16px">
<div style="background:${C.green};color:${C.ivory};border-radius:14px 14px 0 0;padding:16px 20px;font-weight:800;font-size:15px">Plus One Homes</div>
<div style="background:#fff;border:1px solid ${C.line};border-top:0;border-radius:0 0 14px 14px;padding:20px">
${body}
</div>
<p style="color:${C.ink2};font-size:11px;margin:12px 4px">${esc(footer)}</p>
</div></body></html>`;
}

/** NZ date and time of a visit: "Thu 14 Jan", "4:30 pm". */
export function visitWhen(at: string | Date): { date: string; time: string } {
  const d = new Date(at);
  return {
    date: d.toLocaleDateString("en-NZ", { timeZone: "Pacific/Auckland", weekday: "short", day: "numeric", month: "short" }).replace(",", "").replace(/\s+/g, " "),
    time: d.toLocaleTimeString("en-NZ", { timeZone: "Pacific/Auckland", hour: "numeric", minute: "2-digit" }).replace(/\s+/g, " "),
  };
}
export const firstName = (n: string | null | undefined) => t(n).split(/\s+/)[0] ?? "";
export const shortAddr = (a: string | null | undefined) => t(a).replace(/,? Auckland \d{4}$/, "");
