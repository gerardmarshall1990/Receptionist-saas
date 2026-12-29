import { NextResponse } from "next/server";
import { runBriefings } from "@/lib/briefingServer";
import { secretOk } from "@/lib/cronAuth";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Morning job, called every 15 minutes by Supabase pg_cron (migration 20) with the shared secret in "x-cron-secret"
 * (or "Authorization: Bearer"). Decides itself whether it's time (lib/briefing.ts briefingDue): builds today's routes
 * and sends the briefings once a day. Preview mode unless BRIEFINGS_LIVE=1 with RESEND_API_KEY and EMAIL_FROM set.
 */
async function handle(req: Request) {
  const presented = req.headers.get("x-cron-secret") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (!secretOk(presented, process.env.CRON_SECRET)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  try {
    return NextResponse.json(await runBriefings({ origin: new URL(req.url).origin }));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
export const POST = handle;
export const GET = handle;
