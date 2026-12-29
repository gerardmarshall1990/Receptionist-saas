import { describe, expect, it } from "vitest";
import { signOfferLink, verifyOfferLink } from "../lib/offerLink";
import { checkOfferSend, offerNote } from "../lib/offerSend";
import { mapsAppFor, navigateUrl } from "../lib/navigate";
import { reasonError } from "../lib/reasons";

const env = { OFFER_LINK_SECRET: "test-secret" };
const cid = "11111111-2222-4333-8444-555555555555";

describe("signed offer links", () => {
  it("round-trips the site id until it expires", () => {
    const now = Date.parse("2026-12-29T00:00:00Z");
    const t = signOfferLink("123-ABC/7", 30, env, now);
    expect(t).not.toContain("test-secret");
    expect(verifyOfferLink(t, env, now + 29 * 86400e3)).toMatchObject({ ok: true, siteId: "123-ABC/7" });
    expect(verifyOfferLink(t, env, now + 31 * 86400e3)).toEqual({ ok: false, error: "this link has expired" });
  });
  it("rejects tampering, another key and junk", () => {
    const t = signOfferLink("S1", 30, env);
    const [, exp, sig] = t.split(".");
    expect(verifyOfferLink(`${Buffer.from("S2").toString("base64url")}.${exp}.${sig}`, env).ok).toBe(false);
    expect(verifyOfferLink(`${t.split(".")[0]}.${(parseInt(exp, 36) + 9e6).toString(36)}.${sig}`, env).ok).toBe(false);
    expect(verifyOfferLink(t, { OFFER_LINK_SECRET: "other" }).ok).toBe(false);
    expect(verifyOfferLink("nope", env).ok).toBe(false);
    expect(verifyOfferLink(t, {}).ok).toBe(false);
    expect(verifyOfferLink(signOfferLink("S1", 30, { CRON_SECRET: "c" }), { CRON_SECRET: "c" }).ok).toBe(true);   // fallback key
    expect(() => signOfferLink("S1", 30, {})).toThrow(/not set/);
  });
});

describe("send my offer request", () => {
  const ok = { site_id: "S1", sms: "021 123 4567", agreed: true, client_id: cid };
  it("needs the agreement tick and a valid detail per channel", () => {
    expect(checkOfferSend(ok)).toMatchObject({ ok: true, value: { sms: "021 123 4567", email: null } });
    expect(checkOfferSend({ ...ok, agreed: false })).toMatchObject({ ok: false, error: expect.stringMatching(/agreed/) });
    expect(checkOfferSend({ ...ok, agreed: "true" as never })).toMatchObject({ ok: false });
    expect(checkOfferSend({ ...ok, sms: "" })).toMatchObject({ ok: false, error: expect.stringMatching(/mobile number or email/) });
    expect(checkOfferSend({ ...ok, sms: "09 836 1234" })).toMatchObject({ ok: false, error: expect.stringMatching(/mobile/) });
    expect(checkOfferSend({ ...ok, sms: null, email: "nope" })).toMatchObject({ ok: false, error: expect.stringMatching(/email/) });
    expect(checkOfferSend({ ...ok, client_id: "x" })).toMatchObject({ ok: false });
  });
  it("the activity note records how, to whom and the agreement", () => {
    expect(offerNote({ sms: "021 123 4567", email: "a@b.nz", name: "Aroha" }, "Hemi"))
      .toBe("Offer sent by text to 021 123 4567 and email to a@b.nz (Aroha). Homeowner agreed to receive this (ticked by Hemi). Includes the QR page link and a PDF link.");
  });
});

describe("navigate", () => {
  it("Apple Maps on iPhone and iPad, Google Maps elsewhere", () => {
    expect(mapsAppFor("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe("apple");
    expect(mapsAppFor("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe("apple");   // iPadOS
    expect(mapsAppFor("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0)).toBe("google");
    expect(mapsAppFor("Mozilla/5.0 (Linux; Android 14; Pixel 8)")).toBe("google");
  });
  it("walking directions to the coordinates, labelled with the address", () => {
    const d = { lat: -36.8812345678, lon: 174.63, address: "14 Kauri St, Henderson" };
    expect(navigateUrl(d, "google")).toBe("https://www.google.com/maps/dir/?api=1&destination=-36.881235%2C174.630000&travelmode=walking");
    expect(navigateUrl(d, "apple")).toBe("https://maps.apple.com/?daddr=-36.881235%2C174.630000&dirflg=w&q=14+Kauri+St%2C+Henderson");
    expect(navigateUrl({ address: "14 Kauri St" }, "google")).toBe("https://www.google.com/maps/dir/?api=1&destination=14+Kauri+St&travelmode=walking");
    expect(navigateUrl({ lat: null, lon: null, address: "14 Kauri St" }, "apple")).toBe("https://maps.apple.com/?daddr=14+Kauri+St&dirflg=w");
  });
});

describe("not-interested reasons", () => {
  it("required for not interested; Other needs a note; nothing on other outcomes", () => {
    expect(reasonError("not_interested", "price", "")).toBeNull();
    expect(reasonError("not_interested", "", "")).toMatch(/Pick why/);
    expect(reasonError("not_interested", "other", "  ")).toMatch(/note/);
    expect(reasonError("not_interested", "other", "Selling")).toBeNull();
    expect(reasonError("not_interested", "grumpy", "")).toMatch(/Unknown/);
    expect(reasonError("no_answer", null, "")).toBeNull();
    expect(reasonError("no_answer", "price", "")).toMatch(/only/);
  });
});
