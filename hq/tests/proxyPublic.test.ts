import { describe, expect, it } from "vitest";
import { PUBLIC } from "../proxy";

// Endpoints called by pg_cron / pg_net carry their own secret check, so the sign-in gate must let them through.
describe("sign-in gate", () => {
  const open = (p: string) => PUBLIC.some((r) => r.test(p));
  it("lets the scheduled and public endpoints through", () => {
    for (const p of ["/api/cron/briefings", "/api/notify/run", "/api/public/offer/x", "/o/123"]) expect(open(p), p).toBe(true);
  });
  it("keeps signed-in endpoints behind it", () => {
    for (const p of ["/api/offer/send", "/api/offer/123", "/map", "/api/route/today"]) expect(open(p), p).toBe(false);
  });
});
