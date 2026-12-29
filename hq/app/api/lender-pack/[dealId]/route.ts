import { NextResponse } from "next/server";
import { supabaseServer, supabaseService } from "@/lib/supabase/server";
import { adminOnly, loadLenderPack, renderLenderPack } from "@/lib/lenderPackServer";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Lender pack PDF for one deal (admins only): summary + customer details as given, site plan, cost breakdown, signed
 * agreement. Every download is logged on the deal. Add ?html=1 to see the pack pages as HTML (no agreement).
 */
export async function GET(req: Request, { params }: { params: Promise<{ dealId: string }> }) {
  const { dealId } = await params;
  const sb = await supabaseServer();
  const who = await adminOnly(sb);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
  try {
    const svc = supabaseService();
    const p = await loadLenderPack(sb, svc, dealId);
    if (!p) return NextResponse.json({ error: "Deal not found, or it has no site" }, { status: 404 });
    const { pdf, filename, html } = await renderLenderPack(p);
    if (new URL(req.url).searchParams.get("html")) return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    await svc.from("deal_log").insert({ deal_id: dealId, kind: "lender_pack_download", note: `Lender pack downloaded (${pdf.length.toLocaleString("en-NZ")} bytes${p.agreement ? "" : ", no signed agreement yet"})`, created_by: who.userId });
    return new NextResponse(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "private, no-store" } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
