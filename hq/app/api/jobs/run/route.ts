import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { runJob } from "@/lib/jobRunner";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Runs one step of a job. Called by the server itself (x-job-secret) or by an admin's "Resume" button. */
export async function POST(req: Request) {
  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  const secret = process.env.JOB_SECRET;
  let ok = !!secret && req.headers.get("x-job-secret") === secret;
  if (!ok) {
    const sb = await supabaseServer();
    const { data: { user } } = await sb.auth.getUser();
    if (user) ok = (await sb.from("profiles").select("role,active").eq("id", user.id).single()).data?.role === "admin";
  }
  if (!ok) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return NextResponse.json(await runJob(id, new URL(req.url).origin));
}
