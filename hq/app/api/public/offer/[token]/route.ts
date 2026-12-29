import { NextResponse } from "next/server";
import { supabaseService } from "@/lib/supabase/server";
import { getSettings } from "@/lib/session";
import { loadOfferSites } from "@/lib/offerData";
import { offerHtml } from "@/lib/templates/offer";
import { htmlToPdf } from "@/lib/pdf";
import { verifyOfferLink } from "@/lib/offerLink";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Public offer PDF behind a signed, expiring link (lib/offerLink.ts), sent to a homeowner by "Send my offer".
 * The token names one site; nothing else can be read through it. Expiry: Settings offer_link_days.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const v = verifyOfferLink(decodeURIComponent(token));
  if (!v.ok) return new NextResponse(`Sorry, ${v.error}. Ask your Plus One contact to send it again.`, { status: v.error.includes("expired") ? 410 : 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const svc = supabaseService();
  const [site] = await loadOfferSites(svc, [v.siteId]);
  if (!site) return new NextResponse("Offer not found.", { status: 404 });
  const pdf = await htmlToPdf(await offerHtml(site, await getSettings(svc as never)), "A4");
  const name = `Plus One offer - ${site.address.replace(/[^\w\s-]/g, "").replace(/\s+/g, " ").trim()}.pdf`;
  return new NextResponse(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}"`, "cache-control": "private, max-age=300", "x-robots-tag": "noindex" } });
}
