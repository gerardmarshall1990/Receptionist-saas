import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { getSettings } from "@/lib/session";
import { loadOfferSites } from "@/lib/offerData";
import { offerHtml } from "@/lib/templates/offer";
import { htmlToPdf } from "@/lib/pdf";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Offer PDF for one site. Signed-in users only; RLS limits closers to their own territory. Add ?html=1 to preview. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const [site] = await loadOfferSites(sb, [decodeURIComponent(id)]);
  if (!site) return NextResponse.json({ error: "site not found or not in your territory" }, { status: 404 });
  const html = await offerHtml(site, await getSettings(sb));
  if (new URL(req.url).searchParams.get("html")) return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  const pdf = await htmlToPdf(html, "A4");
  const name = `Plus One offer - ${site.address.replace(/[^\w\s-]/g, "").replace(/\s+/g, " ").trim()}.pdf`;
  return new NextResponse(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}"`, "cache-control": "private, max-age=300" } });
}
