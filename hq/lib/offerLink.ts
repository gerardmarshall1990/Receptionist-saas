/**
 * Signed, expiring public links to one site's offer PDF, for "Send my offer" (/api/public/offer/<token>).
 * token = base64url(site_id) "." expiry (unix seconds, base 36) "." HMAC-SHA256 signature (first 128 bits, base64url).
 * The key is derived from OFFER_LINK_SECRET, or from CRON_SECRET when that isn't set; nothing secret is in the URL.
 * Expiry: Settings offer_link_days (default 30).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

type Env = Record<string, string | undefined>;
function key(env: Env): Buffer | null {
  const s = env.OFFER_LINK_SECRET?.trim() || env.CRON_SECRET?.trim();
  return s ? createHmac("sha256", s).update("hq-offer-link-v1").digest() : null;
}
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const sig = (k: Buffer, payload: string) => createHmac("sha256", k).update(payload).digest().subarray(0, 16).toString("base64url");

export function signOfferLink(siteId: string, days: number, env: Env = process.env, now = Date.now()): string {
  const k = key(env);
  if (!k) throw new Error("OFFER_LINK_SECRET (or CRON_SECRET) is not set");
  const exp = Math.floor(now / 1000 + Math.max(1, days) * 86400).toString(36);
  const payload = `${b64(siteId)}.${exp}`;
  return `${payload}.${sig(k, payload)}`;
}

export function verifyOfferLink(token: string, env: Env = process.env, now = Date.now()): { ok: true; siteId: string; expires: Date } | { ok: false; error: string } {
  const k = key(env);
  if (!k) return { ok: false, error: "links are not set up" };
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return { ok: false, error: "bad link" };
  const [site, exp, s] = parts;
  const want = Buffer.from(sig(k, `${site}.${exp}`)), got = Buffer.from(s);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, error: "bad link" };
  const expires = new Date(parseInt(exp, 36) * 1000);
  if (!Number.isFinite(expires.getTime()) || expires.getTime() < now) return { ok: false, error: "this link has expired" };
  return { ok: true, siteId: Buffer.from(site, "base64url").toString("utf8"), expires };
}
