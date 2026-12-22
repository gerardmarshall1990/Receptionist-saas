import { NextResponse, after } from "next/server";
import { supabaseServer, supabaseService } from "@/lib/supabase/server";
import { getSettings } from "@/lib/session";
import { planJob, type CreateSpec } from "@/lib/jobs";
import { kick } from "@/lib/jobRunner";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Admin: create a download job. Body = CreateSpec. */
export async function POST(req: Request) {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const { data: me } = await sb.from("profiles").select("role,active").eq("id", user.id).single();
  if (me?.role !== "admin" || !me.active) return NextResponse.json({ error: "admins only" }, { status: 403 });
  const spec = (await req.json()) as CreateSpec;
  try {
    const { params, total } = await planJob(sb, spec, await getSettings(sb));
    if (!total) return NextResponse.json({ error: "Nothing to print for that choice." }, { status: 400 });
    const { data: job, error } = await supabaseService().from("jobs").insert({ kind: spec.kind, params, total, created_by: user.id }).select("id").single();
    if (error) throw new Error(error.message);
    const origin = new URL(req.url).origin;
    after(() => kick(job.id, origin));
    return NextResponse.json({ id: job.id, total });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
