import { NextResponse } from "next/server";
import { supabaseServer, supabaseService } from "@/lib/supabase/server";
import { checkOfferSend, offerNote } from "@/lib/offerSend";
import { runOutbox } from "@/lib/messagesServer";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * "Send my offer" (door screen and site panel): texts and/or emails the homeowner the QR page link and a signed PDF
 * link. Signed-in staff only, for a site they can see (RLS). Needs the "homeowner agreed to receive this" tick: the
 * send and the tick are logged in the site's activity (a note, so the site's status doesn't change). Idempotent on
 * client_id: pressing Send twice sends once.
 */
export async function POST(req: Request) {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const chk = checkOfferSend(await req.json().catch(() => ({})));
  if (!chk.ok) return NextResponse.json({ error: chk.error }, { status: 400 });
  const v = chk.value;
  const [{ data: me }, { data: site }] = await Promise.all([
    sb.from("profiles").select("id,name,active").eq("id", user.id).maybeSingle(),
    sb.from("sites").select("site_id").eq("site_id", v.site_id).maybeSingle(),
  ]);
  if (!me?.active) return NextResponse.json({ error: "account inactive" }, { status: 403 });
  if (!site) return NextResponse.json({ error: "Site not found or not in your territory." }, { status: 404 });
  if (v.lead_id && !(await sb.from("leads").select("id").eq("id", v.lead_id).maybeSingle()).data) v.lead_id = null;

  const svc = supabaseService();
  const act = await svc.from("activities").upsert({ client_id: v.client_id, site_id: v.site_id, closer_id: user.id, type: "admin_note", note: offerNote(v, me.name ?? "") },
    { onConflict: "client_id", ignoreDuplicates: true });
  if (act.error) return NextResponse.json({ error: act.error.message }, { status: 500 });
  const rows = (["sms", "email"] as const).filter((c) => v[c]).map((c) => ({
    event_key: `offer:${v.client_id}:${c}`, kind: "offer", channel: c, recipient_type: "homeowner", to_address: v[c],
    template: c === "sms" ? "tpl_offer_sms" : "tpl_offer_email", status: "queued", lead_id: v.lead_id, site_id: v.site_id,
    closer_id: user.id, created_by: user.id, meta: { name: v.name, agreed: true, agreed_by: user.id, agreed_at: new Date().toISOString() },
  }));
  const ins = await svc.from("messages").upsert(rows, { onConflict: "event_key", ignoreDuplicates: true }).select("id");
  if (ins.error) return NextResponse.json({ error: ins.error.message }, { status: 500 });
  const ids = (ins.data ?? []).map((r: { id: string }) => r.id);
  if (ids.length) await runOutbox({ ids, origin: new URL(req.url).origin }).catch(() => null);   // the minute sweep retries
  const { data: out } = await svc.from("messages").select("channel,status,error,to_address").in("event_key", rows.map((r) => r.event_key));
  return NextResponse.json({ ok: true, messages: out ?? [] });
}
