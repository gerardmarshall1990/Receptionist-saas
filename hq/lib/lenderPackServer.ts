import "server-only";
/**
 * Lender pack: load a deal's data (as the signed-in admin, RLS applies), render the pack pages to PDF and append the
 * signed agreement from Storage. Used by GET /api/lender-pack/[dealId] (download) and its /send route (email).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadOfferSites } from "./offerData";
import { htmlToPdf } from "./pdf";
import { displayAddress } from "./templates/common";
import { lenderPackHtml, type LenderPackData, type LenderPackLender } from "./templates/lenderPack";
import { AGREEMENT_BUCKET, packFileName } from "./lenderPack";
import { assemblePack, countAgreementPages } from "./lenderPackPdf";
import { getSettings } from "./session";
import type { Settings } from "./types";

export interface AdminCheck { ok: true; userId: string }
/** Signed-in active admin, or the HTTP status and message to return. */
export async function adminOnly(sb: SupabaseClient): Promise<AdminCheck | { ok: false; status: number; error: string }> {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { ok: false, status: 401, error: "sign in" };
  const { data: me } = await sb.from("profiles").select("role, active").eq("id", user.id).maybeSingle();
  if (me?.role !== "admin" || !me.active) return { ok: false, status: 403, error: "admins only" };
  return { ok: true, userId: user.id };
}

type DealRow = LenderPackData["deal"] & { site_id: string | null; lead_id: string | null; closer_id: string | null; lender_id: string | null;
  agreement_path: string | null; agreement_name: string | null; agreement_uploaded_at: string | null };

/** Everything the pack needs; null when the deal isn't there (or has no site). `svc` reads the agreement file. */
export async function loadLenderPack(sb: SupabaseClient, svc: SupabaseClient, dealId: string, lenderOverride?: LenderPackLender | null) {
  const { data: deal, error } = await sb.from("deals")
    .select("id,product,stage,supplier,lender,all_in_cost,signed_at,cooling_off_until,site_id,lead_id,closer_id,lender_id,agreement_path,agreement_name,agreement_uploaded_at")
    .eq("id", dealId).maybeSingle<DealRow>();
  if (error) throw new Error(error.message);
  if (!deal?.site_id) return null;
  const [sites, lead, closer, lender, settings] = await Promise.all([
    loadOfferSites(sb, [deal.site_id]),
    // the customer's details exactly as they gave them (the lead) — never title / LINZ owner data
    deal.lead_id ? sb.from("leads").select("name,phone,email").eq("id", deal.lead_id).maybeSingle() : Promise.resolve({ data: null }),
    deal.closer_id ? sb.from("profiles").select("name,phone").eq("id", deal.closer_id).maybeSingle() : Promise.resolve({ data: null }),
    lenderOverride !== undefined ? Promise.resolve({ data: lenderOverride })
      : deal.lender_id ? sb.from("lenders").select("name,contact_name,email,phone").eq("id", deal.lender_id).maybeSingle() : Promise.resolve({ data: null }),
    getSettings(sb as never),
  ]);
  const site = sites[0];
  if (!site) return null;
  let agreement: Uint8Array | null = null;
  if (deal.agreement_path) {
    const f = await svc.storage.from(AGREEMENT_BUCKET).download(deal.agreement_path);
    if (f.error || !f.data) throw new Error(`Couldn't read the signed agreement: ${f.error?.message ?? "missing"}`);
    agreement = new Uint8Array(await f.data.arrayBuffer());
  }
  const pages = await countAgreementPages(agreement);
  const data: LenderPackData = {
    deal, site,
    customer: lead.data ? { name: lead.data.name ?? null, phone: lead.data.phone ?? null, email: lead.data.email ?? null } : null,
    closer: closer.data ? { name: closer.data.name ?? null, phone: closer.data.phone ?? null } : null,
    lender: (lender.data as LenderPackLender | null) ?? null,
    agreement: agreement ? { name: deal.agreement_name, uploaded_at: deal.agreement_uploaded_at, pages } : null,
  };
  return { data, settings, agreement };
}

/** The finished PDF and its file name. */
export async function renderLenderPack(p: { data: LenderPackData; settings: Settings; agreement: Uint8Array | null }) {
  const html = lenderPackHtml(p.data, p.settings);
  const packPdf = await htmlToPdf(html, "A4");
  const addr = displayAddress(p.data.site);
  const pdf = await assemblePack(new Uint8Array(packPdf), p.agreement, `Lender pack ${addr}`);
  return { pdf, filename: packFileName(addr), html };
}
