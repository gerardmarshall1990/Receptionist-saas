import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { getSettings } from "@/lib/session";
import { agreementHtml } from "@/lib/templates/agreement";
import { htmlToPdf } from "@/lib/pdf";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Customer agreement PDF with the company details from Settings. ?site=<id> fills in the property address; ?html=1 previews. */
export async function GET(req: Request) {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const url = new URL(req.url);
  const siteId = url.searchParams.get("site");
  let propertyAddress: string | null = null;
  if (siteId) {
    const { data } = await sb.from("sites").select("address").eq("site_id", siteId).maybeSingle();
    if (!data) return NextResponse.json({ error: "site not found or not in your territory" }, { status: 404 });
    propertyAddress = data.address;
  }
  const html = agreementHtml(await getSettings(sb), { propertyAddress });
  if (url.searchParams.get("html")) return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  const pdf = await htmlToPdf(html, "A4");
  return new NextResponse(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="Plus One customer agreement.pdf"`, "cache-control": "private, no-store" } });
}
