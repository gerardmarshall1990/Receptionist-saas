import { getSettings, requireAdmin } from "@/lib/session";
import PipelineBoard from "@/components/pipeline/PipelineBoard";
import { stageLimit, type BoardDeal } from "@/lib/pipeline";
import { shortAddress } from "@/lib/templates/common";

export const metadata = { title: "Pipeline" };

type Row = { id: string; stage: string; product: string; closer_id: string | null; all_in_cost: number | null; our_fee: number | null;
  cooling_off_until: string | null; signed_at: string | null; stage_entered_at: string | null;
  sites: { address: string; suburb: string } | null; profiles: { name: string | null; email: string | null } | null };
type Age = { deal_id: string; entered_at: string | null; days_in_stage: number | null; limit_days: number | null; stuck: boolean };

/** Deals by stage (admins). Days in stage and "stuck" come from deal_stage_age() (Settings → Deal alerts). */
export default async function PipelinePage() {
  const { supabase } = await requireAdmin();
  const [{ data: deals, error }, { data: ages }, settings, { data: people }] = await Promise.all([
    supabase.from("deals").select("id,stage,product,closer_id,all_in_cost,our_fee,cooling_off_until,signed_at,stage_entered_at,sites(address,suburb),profiles:closer_id(name,email)").order("created_at"),
    supabase.rpc("deal_stage_age"),
    getSettings(supabase),
    supabase.from("profiles").select("id,name,email,role,active").order("name"),
  ]);
  const age = new Map(((ages ?? []) as Age[]).map((a) => [a.deal_id, a]));
  const rows: BoardDeal[] = ((deals ?? []) as unknown as Row[]).map((d) => {
    const a = age.get(d.id);
    return {
      id: d.id, stage: d.stage, product: d.product, closer_id: d.closer_id, closer: d.profiles?.name || d.profiles?.email || null,
      address: shortAddress(d.sites?.address ?? "—"), suburb: d.sites?.suburb ?? "",
      all_in_cost: d.all_in_cost == null ? null : Number(d.all_in_cost), our_fee: d.our_fee == null ? null : Number(d.our_fee),
      cooling_off_until: d.cooling_off_until, signed_at: d.signed_at,
      entered_at: a?.entered_at ?? d.stage_entered_at, days: a?.days_in_stage ?? null, limit: a?.limit_days ?? stageLimit(d.stage, settings), stuck: !!a?.stuck,
    };
  });
  const closers = ((people ?? []) as { id: string; name: string | null; email: string | null; role: string; active: boolean }[])
    .filter((p) => rows.some((r) => r.closer_id === p.id) || (p.role === "closer" && p.active)).map((p) => ({ id: p.id, name: p.name || p.email || "—" }));
  const lines = { deal_alert_site_check_days: settings.deal_alert_site_check_days ?? null, deal_alert_finance_days: settings.deal_alert_finance_days ?? null, deal_alert_approved_days: settings.deal_alert_approved_days ?? null };
  return <PipelineBoard initial={rows} closers={closers} lines={lines} loadError={error?.message ?? null} />;
}
