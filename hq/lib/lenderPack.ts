/**
 * Lender pack assembly and checks (no server imports, unit-tested):
 *  - the signed agreement upload: PDF, JPG or PNG up to AGREEMENT_MAX_BYTES, checked by its first bytes, not its name;
 *  - (PDF assembly is in lib/lenderPackPdf.ts, kept apart so pages that upload don't load pdf-lib);
 *  - the "Email to lender" request.
 */

export const AGREEMENT_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type AgreementType = (typeof AGREEMENT_TYPES)[number];
/** Same as the deal-docs bucket's file size limit (migration 25). */
export const AGREEMENT_MAX_BYTES = 10 * 1024 * 1024;
export const AGREEMENT_BUCKET = "deal-docs";

/** What the bytes really are (PDF / JPEG / PNG), or null. */
export function sniffType(b: Uint8Array): AgreementType | null {
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "application/pdf"; // %PDF-
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  return null;
}

/** Checks a chosen file before upload (the bucket enforces type and size again). */
export function checkAgreementFile(f: { name: string; size: number; type: string }): { ok: true; ext: string } | { ok: false; error: string } {
  if (!f.size) return { ok: false, error: "That file is empty." };
  if (f.size > AGREEMENT_MAX_BYTES) return { ok: false, error: `That file is ${(f.size / 1048576).toFixed(1)} MB; the limit is ${AGREEMENT_MAX_BYTES / 1048576} MB.` };
  if (!(AGREEMENT_TYPES as readonly string[]).includes(f.type)) return { ok: false, error: "Upload a PDF, JPG or PNG." };
  return { ok: true, ext: f.type === "application/pdf" ? "pdf" : f.type === "image/png" ? "png" : "jpg" };
}
/** Storage path for a deal's agreement: "<deal id>/agreement-<time>.<ext>" (the deals check constraint wants the prefix). */
export const agreementPath = (dealId: string, ext: string, now = Date.now()) => `${dealId}/agreement-${now}.${ext}`;

/** "Plus One lender pack - 12 Example Street.pdf" */
export function packFileName(address: string): string {
  return `Plus One lender pack - ${address.replace(/[^\w\s-]/g, "").replace(/\s+/g, " ").trim() || "deal"}.pdf`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export interface LenderSendInput { lender_id?: string; subject?: string; body?: string; client_id?: string }
export interface LenderSendClean { lender_id: string; subject: string; body: string; client_id: string }
export function checkLenderSend(i: LenderSendInput): { ok: true; value: LenderSendClean } | { ok: false; error: string } {
  const subject = String(i.subject ?? "").replace(/[\r\n]+/g, " ").trim(), body = String(i.body ?? "").trim();
  if (!i.lender_id || !UUID.test(i.lender_id)) return { ok: false, error: "Choose a lender." };
  if (!subject) return { ok: false, error: "Add a subject." };
  if (subject.length > 200) return { ok: false, error: "The subject is too long (200 characters at most)." };
  if (!body) return { ok: false, error: "Add a message." };
  if (body.length > 5000) return { ok: false, error: "The message is too long (5,000 characters at most)." };
  if (!i.client_id || !UUID.test(i.client_id)) return { ok: false, error: "Missing request id." };
  return { ok: true, value: { lender_id: i.lender_id, subject, body, client_id: i.client_id } };
}
