import { NextResponse } from "next/server";
import { supabaseServer, supabaseService } from "@/lib/supabase/server";
import { getSettings } from "@/lib/session";
import { ensureRoute } from "@/lib/routeServer";
import { nzParts } from "@/lib/time";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The signed-in closer's route for today (NZ day): the saved one, or built and saved now (lib/routeServer.ts).
 * Body (optional): { lat, lon } = where they are, used to start the walk when nothing is carried over.
 */
export async function POST(req: Request) {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const me = await sb.from("profiles").select("active").eq("id", user.id).maybeSingle();
  if (!me.data?.active) return NextResponse.json({ error: "inactive" }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { lat?: unknown; lon?: unknown };
  const lat = Number(b.lat), lon = Number(b.lon);
  const start = Number.isFinite(lat) && Number.isFinite(lon) && b.lat != null && b.lon != null ? { lat, lon } : null;
  try {
    const svc = supabaseService();
    const settings = await getSettings(svc);
    const day = nzParts().day;
    const view = await ensureRoute(svc, user.id, day, settings, { source: "app", start });
    return NextResponse.json(view ?? { error: "inactive" }, { status: view ? 200 : 403 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
