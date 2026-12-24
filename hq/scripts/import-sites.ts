/**
 * Load the scanner output into Supabase.
 *   npm run import:sites                         service-role key from hq/.env.local (supabase-js)
 *   npm run import:sites -- --ref <project-ref>  through the Supabase Management API (SQL), with a personal access
 *                                                token in SUPABASE_ACCESS_TOKEN (or injected by a proxy)
 *   add --csv <path> to load another file
 * Loads every CSV column into `sites` (upsert on site_id; campaign fields such as status/territory are kept) and
 * the plans from data/plans.jsonl.gz into `site_plans`. Safe to re-run.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { mapRows, parseCsv } from "../lib/siteCsv";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const CSV = arg("--csv") ?? path.join(process.cwd(), "../granny-site-finder/output/auckland_tier1_tier2_deduped.csv");
const PLANS = path.join(process.cwd(), "data/plans.jsonl.gz");
const REF = arg("--ref");

async function sql(query: string): Promise<unknown[]> {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN ?? "proxy-injected"}`, "content-type": "application/json" },
      body: JSON.stringify({ query }),
    });
    const text = await r.text();
    if (r.ok) return JSON.parse(text || "[]");
    if (attempt < 4 && (r.status >= 500 || r.status === 429)) { await new Promise((s) => setTimeout(s, 2000 * attempt)); continue; }
    throw new Error(`SQL ${r.status}: ${text.slice(0, 400)}`);
  }
}
/** dollar-quoted literal with a random tag, so the JSON can never close it */
const lit = (json: string) => { const tag = "j" + crypto.randomBytes(6).toString("hex"); return "$" + tag + "$" + json + "$" + tag + "$"; };

async function viaSql(rows: Record<string, unknown>[], plans: { site_id: string; plan: unknown }[]) {
  const cols = Object.keys(rows[0]);
  const q = cols.map((c) => `"${c}"`).join(",");
  const upd = cols.filter((c) => c !== "site_id").map((c) => `"${c}" = excluded."${c}"`).join(",");
  for (let i = 0; i < rows.length; i += 1500) {
    await sql(`insert into public.sites (${q}) select ${q} from json_populate_recordset(null::public.sites, ${lit(JSON.stringify(rows.slice(i, i + 1500)))}::json)
               on conflict (site_id) do update set ${upd}`);
    process.stdout.write(`\r  sites ${Math.min(i + 1500, rows.length).toLocaleString()} / ${rows.length.toLocaleString()}`);
  }
  console.log();
  for (let i = 0; i < plans.length; i += 1000) {
    await sql(`insert into public.site_plans (site_id, plan) select site_id, plan from json_populate_recordset(null::public.site_plans, ${lit(JSON.stringify(plans.slice(i, i + 1000)))}::json)
               on conflict (site_id) do update set plan = excluded.plan`);
    process.stdout.write(`\r  plans ${Math.min(i + 1000, plans.length).toLocaleString()} / ${plans.length.toLocaleString()}`);
  }
  console.log();
  const keep = lit(JSON.stringify(rows.map((r) => r.site_id)));
  const stale = (await sql(`with keep as (select json_array_elements_text(${keep}::json) id)
    select count(*)::int n from public.sites where site_id not in (select id from keep)`)) as { n: number }[];
  if (stale[0]?.n) console.log(`  note: ${stale[0].n.toLocaleString()} sites in the database are not in this CSV (left in place)`);
  const [t] = (await sql(`select count(*)::int sites, count(*) filter (where tier = 'tier1')::int tier1, count(*) filter (where tier = 'tier2')::int tier2,
    count(*) filter (where ipa)::int ipa, (select count(*)::int from public.site_plans) plans from public.sites`)) as Record<string, number>[];
  console.log("database now:", t);
}

async function viaClient(rows: Record<string, unknown>[], plans: { site_id: string; plan: unknown }[]) {
  const { serviceClient } = await import("./_env");
  const sb = serviceClient();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from("sites").upsert(rows.slice(i, i + 500), { onConflict: "site_id" });
    if (error) throw new Error(`sites batch at ${i}: ${error.message}`);
    process.stdout.write(`\r  sites ${Math.min(i + 500, rows.length).toLocaleString()} / ${rows.length.toLocaleString()}`);
  }
  console.log();
  for (let i = 0; i < plans.length; i += 500) {
    const { error } = await sb.from("site_plans").upsert(plans.slice(i, i + 500), { onConflict: "site_id" });
    if (error) throw new Error(`plans batch at ${i}: ${error.message}`);
    process.stdout.write(`\r  plans ${Math.min(i + 500, plans.length).toLocaleString()} / ${plans.length.toLocaleString()}`);
  }
  console.log();
}

async function main() {
  const rows = mapRows(parseCsv(fs.readFileSync(CSV, "utf8")));
  const ids = new Set(rows.map((r) => r.site_id as string));
  const lines = zlib.gunzipSync(fs.readFileSync(PLANS)).toString("utf8").split("\n").filter(Boolean);
  const plans = lines.map((l) => { const { site_id, ...plan } = JSON.parse(l); return { site_id: String(site_id), plan }; }).filter((p) => ids.has(p.site_id));
  console.log(`${rows.length.toLocaleString()} sites from ${path.basename(CSV)}, ${plans.length.toLocaleString()} plans`);
  await (REF ? viaSql(rows, plans) : viaClient(rows, plans));
  console.log("done");
}
main().catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
