import "server-only";
/**
 * The outbox runner: claims due rows from public.messages (queued by the lead/visit triggers in migration 22 or by
 * "Send my offer"), renders each from the Settings templates, then sends it (ClickSend / Resend / webhook) or keeps it
 * as a preview. Called by /api/notify/run (pg_net poke on every new lead/visit + pg_cron every minute) and straight
 * after "Send my offer". Every outcome is written back to the row: preview, sent (provider id), failed (error),
 * cancelled (e.g. the visit moved) or queued again for a retry (3 attempts, 2 / 4 minutes apart).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseService } from "./supabase/server";
import { getSettings } from "./session";
import { companyLine } from "./templates/common";
import { signOfferLink } from "./offerLink";
import { clickSend, isEmail, isNzMobile, messagesMode, postWebhook, sendEmail, type EmailAttachment, type Env, type SendResult } from "./providers";
import { AGREEMENT_BUCKET } from "./lenderPack";
import { DEAL_STAGE_LABEL } from "./types";
import { emailHtml, firstName, render, renderHomeowner, senderComplete, shortAddr, TEMPLATE_FIELDS, visitWhen, type TemplateKind, type Vars } from "./messages";
import { SOURCE_LABEL, type Settings } from "./types";

export interface MessageRow {
  id: string; event_key: string; kind: string; channel: "sms" | "email" | "webhook"; recipient_type: string; recipient_id: string | null;
  to_address: string | null; template: string | null; status: string; attempts: number; lead_id: string | null; visit_id: string | null;
  site_id: string | null; closer_id: string | null; meta: Record<string, unknown>; created_at: string; deal_id?: string | null;
}
export interface OutboxResult { claimed: number; sent: number; preview: number; failed: number; retry: number; cancelled: number; mode: string }
type Rendered = { to: string | null; subject?: string; body: string; html?: string; webhook?: unknown; warn?: string };
class Stop extends Error { constructor(public status: "cancelled" | "failed" | "skipped", msg: string) { super(msg); } }

const base = (origin?: string) => (process.env.NEXT_PUBLIC_SITE_URL || origin || "").replace(/\/$/, "");
const MAX_ATTEMPTS = 3;

export async function runOutbox(opts: { ids?: string[]; limit?: number; origin?: string; env?: Env } = {}): Promise<OutboxResult> {
  const env = opts.env ?? process.env;
  const svc = supabaseService();
  const mode = messagesMode(env);
  const out: OutboxResult = { claimed: 0, sent: 0, preview: 0, failed: 0, retry: 0, cancelled: 0, mode: mode.label };
  const claim = await svc.rpc("claim_messages", { p_limit: opts.limit ?? 50, p_ids: opts.ids ?? null });
  if (claim.error) throw new Error(`claim_messages: ${claim.error.message}`);
  const rows = (claim.data ?? []) as MessageRow[];
  out.claimed = rows.length;
  if (!rows.length) return out;
  const settings = await getSettings(svc as never);
  for (const m of rows) {
    const done = (patch: Record<string, unknown>) => svc.from("messages").update(patch).eq("id", m.id);
    let r: Rendered | null = null;
    try {
      r = await build(svc, m, settings, base(opts.origin), env);
      const fields = { to_address: r.to ?? m.to_address, subject: r.subject ?? null, body: r.body, html: r.html ?? null };
      const live = m.channel === "sms" ? mode.sms.live : m.channel === "email" ? mode.email.live : mode.webhook.live;
      if (!live) { await done({ ...fields, status: "preview", error: r.warn ?? null, provider: null }); out.preview++; continue; }
      if (m.recipient_type === "homeowner" && !senderComplete(settings))
        throw new Stop("failed", "Add a contact phone, email or website in Settings → Company details: messages to homeowners must say how to reach the sender");
      if (!r.to) throw new Stop("failed", m.channel === "email" ? "No email address on file" : "No mobile number on file");
      let res: SendResult;
      if (m.channel === "sms") res = await clickSend.send(r.to, r.body, m.id, env);
      else if (m.channel === "email") res = await sendEmail({ to: r.to, subject: r.subject ?? "", html: r.html ?? "", text: r.body, idempotencyKey: `hq-msg-${m.id}`, attachments: await attachmentsFor(svc, m) }, env);
      else res = await postWebhook(r.to, r.webhook, env);
      const provider = m.channel === "sms" ? clickSend.name : m.channel === "email" ? "resend" : "webhook";
      if (res.ok) { await done({ ...fields, status: "sent", provider, provider_id: res.id ?? null, sent_at: new Date().toISOString(), error: null }); out.sent++; continue; }
      if (m.attempts < MAX_ATTEMPTS) {
        await done({ ...fields, status: "queued", provider, error: `Attempt ${m.attempts}: ${res.error}`, send_after: new Date(Date.now() + 2 ** m.attempts * 60e3).toISOString() });
        out.retry++; continue;
      }
      await done({ ...fields, status: "failed", provider, error: res.error ?? "failed" }); out.failed++;
    } catch (e) {
      const st = e instanceof Stop ? e.status : "failed";
      const msg = (e as Error).message.slice(0, 500);
      await done({ status: st, error: msg, ...(r ? { body: r.body, subject: r.subject ?? null, html: r.html ?? null } : {}) });
      if (st === "cancelled") out.cancelled++; else out.failed++;
    }
  }
  return out;
}

/** The file a message carries (lender pack: meta.attachment_path in the deal-docs bucket, saved when it was queued). */
async function attachmentsFor(svc: SupabaseClient, m: MessageRow): Promise<EmailAttachment[] | undefined> {
  const path = typeof m.meta?.attachment_path === "string" ? m.meta.attachment_path : null;
  if (!path) return undefined;
  const { data, error } = await svc.storage.from(AGREEMENT_BUCKET).download(path);
  if (error || !data) throw new Stop("failed", `Attachment missing: ${error?.message ?? path}`);
  return [{ filename: String(m.meta.attachment_name ?? path.split("/").pop()), content: new Uint8Array(await data.arrayBuffer()) }];
}

async function one<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T | null> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return (data as T) ?? null;
}
async function staffEmail(svc: SupabaseClient, id: string | null, onFile: string | null): Promise<string | null> {
  if (isEmail(onFile)) return onFile!.trim();
  if (!id) return null;
  const u = await svc.auth.admin.getUserById(id).catch(() => null);
  return u?.data?.user?.email ?? null;
}
type Lead = { id: string; name: string | null; phone: string | null; email: string | null; best_time: string | null; source: string; created_at: string; site_id: string | null; sites: { address: string | null } | null };
type Person = { id: string; name: string | null; phone: string | null; email: string | null };

/** Render one message from the current templates and data. Throws Stop to cancel / fail it with a reason. */
export async function build(svc: SupabaseClient, m: MessageRow, s: Settings, site: string, env: Env): Promise<Rendered> {
  const S = s as unknown as Record<string, string>;
  if (m.kind === "lender_pack") {
    // subject and text as the admin edited them in the "Email to lender" dialog (meta), sent to the lender's address
    const subject = String(m.meta?.subject ?? "").trim(), body = String(m.meta?.body ?? "").trim();
    if (!subject || !body) throw new Stop("failed", "No subject or message saved with this send");
    if (!isEmail(m.to_address)) throw new Stop("failed", `${m.to_address ?? "(blank)"} isn't an email address`);
    return { to: m.to_address!.trim(), subject, body, html: emailHtml(subject, body, companyLine(s) || "Plus One Homes") };
  }
  if (m.kind === "deal_stuck") {
    const id = m.deal_id ?? null;
    const deal = id ? await one<{ id: string; stage: string; stage_entered_at: string | null; sites: { address: string | null } | null }>(
      svc.from("deals").select("id,stage,stage_entered_at,sites(address)").eq("id", id).maybeSingle()) : null;
    if (!deal) throw new Stop("cancelled", "Deal no longer exists");
    const stage = String(m.meta?.stage ?? "");
    if (deal.stage !== stage) throw new Stop("cancelled", `Deal has moved on to ${DEAL_STAGE_LABEL[deal.stage] ?? deal.stage}`);
    const where = shortAddr(deal.sites?.address ?? "") || "A deal";
    const label = DEAL_STAGE_LABEL[stage] ?? stage;
    const subject = `Deal stuck: ${where} (${label}, ${m.meta?.days} days)`;
    const body = `${where} has been in ${label} for ${m.meta?.days} days. The alert line for ${label} is ${m.meta?.limit_days} days (Settings → Deal alerts).\n\nOpen the deal: ${site}/deals/${deal.id}\nPipeline board: ${site}/deals/pipeline`;
    const to = await staffEmail(svc, m.recipient_id, m.to_address);
    if (!to) throw new Stop("failed", "No email address for this admin");
    return { to, subject, body, html: emailHtml(subject, body, "Sent by Plus One HQ.") };
  }

  const lead = m.lead_id ? await one<Lead>(svc.from("leads").select("id,name,phone,email,best_time,source,created_at,site_id,sites(address)").eq("id", m.lead_id).maybeSingle()) : null;
  const closer = m.closer_id ? await one<Person>(svc.from("profiles").select("id,name,phone,email").eq("id", m.closer_id).maybeSingle()) : null;
  const siteRow = !lead?.sites && m.site_id ? await one<{ address: string | null }>(svc.from("sites").select("address").eq("site_id", m.site_id).maybeSingle()) : null;
  const address = shortAddr(lead?.sites?.address ?? siteRow?.address ?? "");
  const tplOf = (k: TemplateKind) => TEMPLATE_FIELDS[k];

  if (m.kind === "webhook") {
    if (!lead) throw new Stop("cancelled", "Lead no longer exists");
    const payload = { lead_id: lead.id, name: lead.name, phone: lead.phone, address: address || null, best_time: lead.best_time, source: lead.source, created_at: lead.created_at, link: `${site}/leads#${lead.id}` };
    return { to: m.to_address, body: JSON.stringify(payload), webhook: payload };
  }

  let vars: Vars;
  let kind: TemplateKind;
  let homeowner = m.recipient_type === "homeowner";
  if (m.kind === "lead_alert") {
    if (!lead) throw new Stop("cancelled", "Lead no longer exists (merged or deleted)");
    kind = "lead_alert"; homeowner = false;
    vars = { name: lead.name ?? "(no name)", address: address || "(no address)", phone: lead.phone ?? "(no phone)", email: lead.email,
      best_time: lead.best_time ?? "not given", source: SOURCE_LABEL[lead.source] ?? lead.source,
      link: m.recipient_type === "admin" ? `${site}/leads#${lead.id}` : `${site}/closer/leads#${lead.id}` };
  } else if (m.kind === "visit_confirm" || m.kind === "visit_reminder") {
    const v = m.visit_id ? await one<{ scheduled_at: string; outcome: string | null; closer_id: string | null }>(svc.from("visits").select("scheduled_at,outcome,closer_id").eq("id", m.visit_id).maybeSingle()) : null;
    if (!v || !lead) throw new Stop("cancelled", "Visit no longer exists");
    if (m.meta?.scheduled_at && Date.parse(String(m.meta.scheduled_at)) !== Date.parse(v.scheduled_at)) throw new Stop("cancelled", "Visit was moved");
    if (m.kind === "visit_reminder" && v.outcome) throw new Stop("cancelled", `Visit has an outcome: ${v.outcome}`);
    if (Date.parse(v.scheduled_at) < Date.now()) throw new Stop("cancelled", "Visit time has passed");
    const who = v.closer_id && v.closer_id !== closer?.id ? await one<Person>(svc.from("profiles").select("id,name,phone,email").eq("id", v.closer_id).maybeSingle()) : closer;
    kind = m.kind;
    vars = { name: firstName(lead.name) || "there", address, ...visitWhen(v.scheduled_at), closer_first: firstName(who?.name) || "Our team", closer_mobile: who?.phone ?? s.contact_phone };
  } else if (m.kind === "offer") {
    if (!m.site_id) throw new Stop("cancelled", "No site");
    kind = "offer";
    const days = Number((s as unknown as { offer_link_days?: number }).offer_link_days ?? 30);
    vars = { name: firstName(String(m.meta?.name ?? lead?.name ?? "")) || "there", address, closer_first: firstName(closer?.name) || "Our team",
      closer_mobile: closer?.phone ?? s.contact_phone, qr_link: `${site}/o/${encodeURIComponent(m.site_id)}`,
      offer_link: `${site}/api/public/offer/${signOfferLink(m.site_id, days, env)}`, link_days: days };
  } else throw new Stop("failed", `Unknown message kind ${m.kind}`);

  // where it goes: homeowners on the detail they gave; staff on their profile
  let to = m.to_address;
  const staff = !homeowner && m.recipient_id ? await one<Person>(svc.from("profiles").select("id,name,phone,email").eq("id", m.recipient_id).maybeSingle()) : null;
  if (m.channel === "sms" && staff) to = staff.phone ?? to;                        // the mobile on the Team page now
  if (m.channel === "email" && !homeowner) to = await staffEmail(svc, m.recipient_id, staff?.email ?? to);
  if (m.channel === "sms" && to && !isNzMobile(to)) throw new Stop(homeowner ? "skipped" : "failed", `${to} isn't a NZ mobile number`);
  if (m.channel === "email" && to && !isEmail(to)) throw new Stop("failed", `${to} isn't an email address`);

  const f = tplOf(kind);
  const r = (tpl: string | undefined) => (homeowner ? renderHomeowner(tpl, vars, s, { sms: m.channel === "sms" }) : render(tpl, vars));
  const missingNote = (miss: string[]) => (miss.length ? `Template placeholders with no value: ${miss.join(", ")}` : undefined);
  if (m.channel === "sms") {
    const b = r(S[f.sms]);
    if (!b.text) throw new Stop("cancelled", "The text template is blank in Settings (message off)");
    return { to, body: b.text, warn: missingNote(b.missing) };
  }
  const sub = render(S[f.subject], { ...vars, company: s.company_legal_name || "Plus One Homes" });
  const b = r(S[f.email]);
  if (!b.text) throw new Stop("cancelled", "The email template is blank in Settings (message off)");
  const footer = homeowner ? (companyLine(s) || "Plus One Homes") : "Sent by Plus One HQ.";
  return { to, subject: sub.text, body: b.text, html: emailHtml(sub.text, b.text, footer), warn: missingNote([...sub.missing, ...b.missing]) };
}
