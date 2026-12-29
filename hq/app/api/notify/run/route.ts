import { NextResponse } from "next/server";
import { runOutbox } from "@/lib/messagesServer";
import { secretOk } from "@/lib/cronAuth";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Sends what's due in the outbox (lib/messagesServer.ts). Called by the database straight after a lead or visit is saved
 * (pg_net) and every minute by pg_cron, with the shared secret in "x-cron-secret" (Vault hq_cron_secret = CRON_SECRET).
 * Preview mode unless MESSAGES_LIVE=1 and the provider variables are set.
 */
async function handle(req: Request) {
  const presented = req.headers.get("x-cron-secret") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (!secretOk(presented, process.env.CRON_SECRET)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  try {
    return NextResponse.json(await runOutbox({ origin: new URL(req.url).origin }));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
export const POST = handle;
export const GET = handle;
