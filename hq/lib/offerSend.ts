/**
 * "Send my offer" request checks (shared by the dialog and /api/offer/send). The homeowner must have agreed to receive
 * it (the closer ticks the box; the tick is logged in the site's activity), and each channel needs a valid detail:
 * a NZ mobile for a text, an email address for an email.
 */
import { isEmail, isNzMobile } from "./providers";

export interface OfferSendInput { site_id?: string; lead_id?: string | null; name?: string | null; sms?: string | null; email?: string | null; agreed?: boolean; client_id?: string }
export interface OfferSendClean { site_id: string; lead_id: string | null; name: string | null; sms: string | null; email: string | null; client_id: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function checkOfferSend(i: OfferSendInput): { ok: true; value: OfferSendClean } | { ok: false; error: string } {
  const sms = String(i.sms ?? "").trim() || null, email = String(i.email ?? "").trim() || null;
  if (!i.site_id) return { ok: false, error: "No site." };
  if (!sms && !email) return { ok: false, error: "Add the homeowner's mobile number or email address." };
  if (sms && !isNzMobile(sms)) return { ok: false, error: "That isn't a NZ mobile number (texts need a 02x number)." };
  if (email && !isEmail(email)) return { ok: false, error: "That isn't an email address." };
  if (i.agreed !== true) return { ok: false, error: "Tick \"Homeowner agreed to receive this\" first." };
  if (!i.client_id || !UUID.test(i.client_id)) return { ok: false, error: "Missing request id." };
  if (i.lead_id && !UUID.test(i.lead_id)) return { ok: false, error: "Bad lead id." };
  return { ok: true, value: { site_id: String(i.site_id), lead_id: i.lead_id || null, name: String(i.name ?? "").trim().slice(0, 120) || null, sms, email, client_id: i.client_id } };
}

/** The activity note that records the send and the homeowner's agreement. */
export function offerNote(v: Pick<OfferSendClean, "sms" | "email" | "name">, by: string): string {
  const how = [v.sms && `text to ${v.sms}`, v.email && `email to ${v.email}`].filter(Boolean).join(" and ");
  return `Offer sent by ${how}${v.name ? ` (${v.name})` : ""}. Homeowner agreed to receive this (ticked by ${by || "the closer"}). Includes the QR page link and a PDF link.`;
}
