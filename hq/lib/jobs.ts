import "server-only";
import { mergePdfs } from "./pdfMerge";
import { nzMidnight } from "./time";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chunkRoutes, loadOfferSites, selectSiteIds, walkingOrder, type OfferSiteRow } from "./offerData";
import { dealRoute } from "./route";
import { dealScore } from "./score";
import { mailersHtml } from "./templates/mailer";
import { offerHtml } from "./templates/offer";
import { routeSheetHtml } from "./templates/routeSheet";
import { htmlToPdf } from "./pdf";
import { buildCsv, type ExportKind } from "./exports";
import type { Settings } from "./types";

/**
 * Jobs resolve their site list once (at creation) into ordered "units": one unit = one route (mailers / route sheets)
 * or one site (offers). Each run step renders the next few units to a part PDF in the private "downloads" bucket.
 * When every unit is done the parts are merged into one file if it's a sensible size; the parts stay downloadable.
 */
export type JobKind = "mailers" | "offers" | "route_sheets" | "csv";
export interface Unit { name: string; subtitle?: string; ids: string[] }
export interface JobParams {
  label: string;
  units?: Unit[];
  csv?: { kind: ExportKind; query: string };
  batch_id?: string;
}
export interface JobRow { id: string; kind: JobKind; params: JobParams; status: string; progress: number; total: number; parts: string[]; file_path: string | null; created_by: string | null }

const BUCKET = "downloads";
const SITES_PER_STEP: Record<JobKind, number> = { mailers: 60, offers: 8, route_sheets: 400, csv: 1 };
const MERGE_LIMIT_SITES = 1500;

export interface CreateSpec {
  kind: JobKind;
  source?: "territory" | "closer" | "batch" | "ids" | "all_closers";
  territory_id?: string; closer_id?: string; batch_id?: string; ids?: string[];
  tier?: string; unknocked?: boolean; day?: string;
  csv?: { kind: ExportKind; query: string };
}

/** Turn a request into ordered units (walking order, split into routes of closer_route_size). */
export async function planJob(sb: SupabaseClient, spec: CreateSpec, settings: Settings): Promise<{ params: JobParams; total: number }> {
  const size = settings.closer_route_size || 60;
  if (spec.kind === "csv") {
    if (!spec.csv) throw new Error("csv kind missing");
    return { params: { label: `CSV · ${spec.csv.kind}`, csv: spec.csv }, total: 1 };
  }
  if (spec.kind === "route_sheets") {
    const day = spec.day || new Date().toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" });
    const closers = spec.source === "all_closers" || !spec.closer_id
      ? ((await sb.from("profiles").select("id,name").eq("role", "closer").eq("active", true).order("name")).data ?? [])
      : ((await sb.from("profiles").select("id,name").eq("id", spec.closer_id)).data ?? []);
    const units: Unit[] = [];
    for (const c of closers as { id: string; name: string }[]) {
      const ids = await closerDay(sb, c.id, day, size, settings);
      if (ids.length) units.push({ name: c.name, subtitle: day, ids });
    }
    return { params: { label: `Route sheets · ${day}${closers.length === 1 ? " · " + (closers[0] as { name: string }).name : ""}`, units }, total: units.reduce((a, u) => a + u.ids.length, 0) };
  }
  // mailers / offers: resolve sites
  let sites: OfferSiteRow[] = [];
  let label = "";
  if (spec.source === "territory" && spec.territory_id) {
    const { data: t } = await sb.from("territories").select("name").eq("id", spec.territory_id).single();
    sites = await selectSiteIds(sb, { territory_id: spec.territory_id, tier: spec.tier, unknocked: spec.unknocked });
    label = `Territory ${t?.name ?? ""}`;
  } else if (spec.source === "closer" && spec.closer_id) {
    const { data: c } = await sb.from("profiles").select("name").eq("id", spec.closer_id).single();
    const day = spec.day || new Date().toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" });
    const ids = await closerDay(sb, spec.closer_id, day, size, settings);
    sites = await loadOfferSites(sb, ids, false);
    return { params: { label: `${spec.kind === "mailers" ? "Mailers" : "Offers"} · ${c?.name ?? "closer"} route ${day}`, units: spec.kind === "mailers" ? [{ name: `${c?.name ?? ""} · ${day}`, ids }] : ids.map((id) => ({ name: id, ids: [id] })) }, total: ids.length };
  } else if (spec.source === "batch" && spec.batch_id) {
    const { data: b } = await sb.from("mailer_batches").select("name,site_ids").eq("id", spec.batch_id).single();
    if (!b) throw new Error("batch not found");
    sites = await loadOfferSites(sb, b.site_ids, false);
    label = `Batch ${b.name}`;
  } else if (spec.ids?.length) {
    sites = await loadOfferSites(sb, spec.ids, false);
    label = `Selection of ${spec.ids.length}`;
  } else throw new Error("nothing selected");
  if (!sites.length) throw new Error("no sites match");
  const ordered = walkingOrder(sites);
  const units: Unit[] = spec.kind === "mailers"
    ? chunkRoutes(ordered, size).map((r, i, all) => ({ name: `${label} · route ${i + 1} of ${all.length}`, subtitle: r[0]?.suburb, ids: r.map((s) => s.site_id) }))
    : ordered.map((s) => ({ name: s.address, ids: [s.site_id] }));
  return { params: { label: `${spec.kind === "mailers" ? "Mailers" : "Offers"} · ${label}`, units, batch_id: spec.batch_id }, total: ordered.length };
}

/** A closer's stops for a day: what they actually did (in time order) for past days, else the next planned route. */
async function closerDay(sb: SupabaseClient, closerId: string, day: string, size: number, settings: Settings): Promise<string[]> {
  const start = nzMidnight(day), end = nzMidnight(new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10));
  const { data: acts } = await sb.from("activities").select("site_id,created_at").eq("closer_id", closerId).gte("created_at", start.toISOString()).lt("created_at", end.toISOString()).order("created_at");
  const done = Array.from(new Set((acts ?? []).map((a: { site_id: string }) => a.site_id)));
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" });
  if (done.length && day < today) return done;
  const left = (await selectSiteIds(sb, { closer_id: closerId, unknocked: true })).filter((s) => !done.includes(s.site_id));
  const startAt = left.length ? left.reduce((a, b) => (b.lon < a.lon ? b : a)) : null;
  return [...done, ...dealRoute(left, startAt, Math.max(0, size - done.length), (s) => dealScore(s, settings).score).map((s) => s.site_id)];
}

/** Process the next slice of a claimed job. Returns true when the job is finished. */
export async function runStep(svc: SupabaseClient, job: JobRow, settings: Settings): Promise<boolean> {
  const dir = `jobs/${job.id}`;
  if (job.kind === "csv") {
    const { csv, name } = await buildCsv(svc, job.params.csv!.kind, new URLSearchParams(job.params.csv!.query));
    const path = `${dir}/${name}`;
    await upload(svc, path, Buffer.from("\uFEFF" + csv), "text/csv");
    await finish(svc, job, path, 1);
    return true;
  }
  const units = job.params.units ?? [];
  // find where we are: count sites already done
  let doneSites = 0, ui = 0;
  while (ui < units.length && doneSites + units[ui].ids.length <= job.progress) { doneSites += units[ui].ids.length; ui++; }
  const batch: Unit[] = [];
  let n = 0;
  while (ui < units.length && (n === 0 || n + units[ui].ids.length <= SITES_PER_STEP[job.kind])) { batch.push(units[ui]); n += units[ui].ids.length; ui++; }
  if (batch.length) {
    const sites = await loadOfferSites(svc, batch.flatMap((u) => u.ids), job.kind !== "route_sheets");
    const byId = new Map(sites.map((s) => [s.site_id, s]));
    const pick = (u: Unit) => u.ids.map((id) => byId.get(id)).filter(Boolean) as OfferSiteRow[];
    let pdf: Buffer;
    if (job.kind === "mailers") pdf = await htmlToPdf(await mailersHtml(batch.map((u) => ({ name: u.name, subtitle: u.subtitle, sites: pick(u) })), settings), "A5");
    else if (job.kind === "route_sheets") pdf = await htmlToPdf(routeSheetHtml(batch.map((u) => ({ closer: u.name, day: u.subtitle ?? "", sites: pick(u) })), settings), "A4");
    else pdf = await mergePdfs(await Promise.all(batch.map(async (u) => htmlToPdf(await offerHtml(pick(u)[0], settings), "A4"))));
    const partName = `${dir}/part-${String(job.parts.length + 1).padStart(4, "0")}.pdf`;
    await upload(svc, partName, pdf, "application/pdf");
    job.parts = [...job.parts, partName];
    job.progress = doneSites + n;
    await svc.from("jobs").update({ parts: job.parts, progress: job.progress, updated_at: new Date().toISOString() }).eq("id", job.id);
  }
  if (ui < units.length) return false;
  // all parts rendered: merge if reasonable, else the parts are the download
  let path: string | null = null;
  if (job.parts.length === 1) path = job.parts[0];
  else if (job.total <= MERGE_LIMIT_SITES) {
    const bufs = await Promise.all(job.parts.map(async (p) => Buffer.from(await (await svc.storage.from(BUCKET).download(p)).data!.arrayBuffer())));
    path = `${dir}/${slug(job.params.label)}.pdf`;
    await upload(svc, path, await mergePdfs(bufs), "application/pdf");
  }
  await finish(svc, job, path, job.total);
  if (job.params.batch_id && path) await svc.from("mailer_batches").update({ pdf_url: path }).eq("id", job.params.batch_id);
  return true;
}

async function finish(svc: SupabaseClient, job: JobRow, path: string | null, progress: number) {
  await svc.from("jobs").update({ status: "done", file_path: path, progress, finished_at: new Date().toISOString(), updated_at: new Date().toISOString(), locked_until: null }).eq("id", job.id);
}
async function upload(svc: SupabaseClient, path: string, body: Buffer, type: string) {
  const { error } = await svc.storage.from(BUCKET).upload(path, body, { contentType: type, upsert: true });
  if (error) throw new Error(`upload failed: ${error.message}`);
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "download";

