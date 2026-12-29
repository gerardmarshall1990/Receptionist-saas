import { NextResponse } from "next/server";
import { supabaseServer, supabaseService } from "@/lib/supabase/server";
import { adminOnly, loadLenderPack, renderLenderPack } from "@/lib/lenderPackServer";
import { AGREEMENT_BUCKET, checkLenderSend } from "@/lib/lenderPack";
import { isEmail } from "@/lib/providers";
import { runOutbox } from "@/lib/messagesServer";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * "Email to lender" (admins only): builds the pack, keeps that exact PDF in Storage (deal-docs/<deal>/packs/), queues
 * an email with it attached to the chosen active lender, logs the send on the deal and sends it straight away (or keeps
 * a preview when messages aren't live). Idempotent on client_id: pressing Send twice sends once.
 */
export async function POST(req: Request, { params }: { params: Promise<{ dealId: string }> }) {
  const { dealId } = await params;
  const sb = await supabaseServer();
  const who = await adminOnly(sb);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
  const chk = checkLenderSend(await req.json().catch(() => ({})));
  if (!chk.ok) return NextResponse.json({ error: chk.error }, { status: 400 });
  const v = chk.value;
  const key = `lender_pack:${v.client_id}`;
  const svc = supabaseService();
  const status = async () => (await svc.from("messages").select("id,status,error,to_address,sent_at").eq("event_key", key).maybeSingle()).data;
  const before = await status();
  if (before) return NextResponse.json({ ok: true, message: before, repeat: true });

  const { data: lender } = await sb.from("lenders").select("id,name,contact_name,email,phone,active").eq("id", v.lender_id).maybeSingle();
  if (!lender?.active) return NextResponse.json({ error: "That lender isn't in the active Lenders list (Settings → Lenders)." }, { status: 400 });
  if (!isEmail(lender.email)) return NextResponse.json({ error: `${lender.name} has no email address in Settings → Lenders.` }, { status: 400 });
  try {
    const p = await loadLenderPack(sb, svc, dealId, lender);
    if (!p) return NextResponse.json({ error: "Deal not found, or it has no site" }, { status: 404 });
    const { pdf, filename } = await renderLenderPack(p);
    const path = `${dealId}/packs/${v.client_id}.pdf`;
    const up = await svc.storage.from(AGREEMENT_BUCKET).upload(path, pdf, { contentType: "application/pdf", upsert: true });
    if (up.error) throw new Error(`Couldn't save the pack: ${up.error.message}`);
    const { data: deal } = await sb.from("deals").select("site_id,lead_id").eq("id", dealId).single();
    const ins = await svc.from("messages").upsert({
      event_key: key, kind: "lender_pack", channel: "email", recipient_type: "lender", to_address: lender.email.trim(), status: "queued",
      // no closer_id: a message with one is readable by that closer, and this is admin business
      deal_id: dealId, site_id: deal?.site_id ?? null, lead_id: deal?.lead_id ?? null, created_by: who.userId,
      meta: { lender_id: lender.id, lender_name: lender.name, subject: v.subject, body: v.body, attachment_path: path, attachment_name: filename,
        bytes: pdf.length, agreement: !!p.agreement },
    }, { onConflict: "event_key", ignoreDuplicates: true }).select("id");
    if (ins.error) throw new Error(ins.error.message);
    const id = (ins.data ?? [])[0]?.id as string | undefined;
    if (id) {
      await svc.from("deal_log").insert({ deal_id: dealId, kind: "lender_pack_sent", message_id: id, lender_id: lender.id, created_by: who.userId,
        note: `Lender pack emailed to ${lender.name} (${lender.email.trim()})${p.agreement ? "" : ", without a signed agreement"}` });
      await runOutbox({ ids: [id], origin: new URL(req.url).origin }).catch(() => null);   // the minute sweep retries
    }
    return NextResponse.json({ ok: true, message: await status() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
