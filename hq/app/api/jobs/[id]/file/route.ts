import { NextResponse } from "next/server";
import { supabaseServer, supabaseService } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** Admin: redirect to a short-lived signed URL for a job's file (or ?part=N). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const { data: job } = await sb.from("jobs").select("file_path,parts").eq("id", id).single(); // RLS: admins only
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  const part = new URL(req.url).searchParams.get("part");
  const path = part ? job.parts?.[Number(part) - 1] : job.file_path;
  if (!path) return NextResponse.json({ error: "file not ready" }, { status: 404 });
  const { data, error } = await supabaseService().storage.from("downloads").createSignedUrl(path, 300, { download: path.split("/").pop() });
  if (error || !data) return NextResponse.json({ error: error?.message ?? "sign failed" }, { status: 500 });
  return NextResponse.redirect(data.signedUrl);
}
