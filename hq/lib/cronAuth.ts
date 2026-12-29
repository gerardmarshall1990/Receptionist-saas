import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time comparison of a presented secret with the expected one (both hashed first so lengths match). */
export function secretOk(presented: string | null | undefined, secret: string | undefined): boolean {
  if (!secret || !presented) return false;
  const a = createHash("sha256").update(presented).digest(), b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}
