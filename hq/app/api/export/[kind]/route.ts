import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { buildCsv, EXPORT_KINDS, type ExportKind } from "@/lib/exports";

export const runtime = "nodejs";
export const maxDuration = 60;

/** CSV downloads for admins. Query string = filters (same keys as the map URL for sites). */
export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!EXPORT_KINDS.includes(kind as ExportKind)) return NextResponse.json({ error: "unknown export" }, { status: 404 });
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const { data: me } = await sb.from("profiles").select("role, active").eq("id", user.id).single();
  if (me?.role !== "admin" || !me.active) return NextResponse.json({ error: "admins only" }, { status: 403 });
  try {
    const { name, csv } = await buildCsv(sb, kind as ExportKind, new URL(req.url).searchParams);
    return new NextResponse("\uFEFF" + csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"` } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
