/**
 * Load the scanner output into Supabase:  npm run import:sites
 *   - sites: every CSV column (upsert on site_id; campaign fields like status/territory are left alone)
 *   - site_plans: parcel, house outlines and footprints from data/plans.jsonl.gz
 * Safe to re-run.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { serviceClient } from "./_env";
import { mapRows, parseCsv } from "../lib/siteCsv";

const CSV = process.argv[2] ?? path.join(process.cwd(), "../granny-site-finder/output/auckland_tier1_tier2_deduped.csv");
const PLANS = path.join(process.cwd(), "data/plans.jsonl.gz");
const BATCH = 500;

async function main() {
  const sb = serviceClient();
  const rows = mapRows(parseCsv(fs.readFileSync(CSV, "utf8")));
  console.log(`sites: ${rows.length.toLocaleString()} rows from ${path.basename(CSV)}`);
  for (let i = 0; i < rows.length; i += BATCH) {
    const { error } = await sb.from("sites").upsert(rows.slice(i, i + BATCH), { onConflict: "site_id" });
    if (error) throw new Error(`sites batch at ${i}: ${error.message}`);
    process.stdout.write(`\r  ${Math.min(i + BATCH, rows.length).toLocaleString()} / ${rows.length.toLocaleString()}`);
  }
  console.log();
  const ids = new Set(rows.map((r) => r.site_id as string));
  const lines = zlib.gunzipSync(fs.readFileSync(PLANS)).toString("utf8").split("\n").filter(Boolean);
  const plans = lines.map((l) => { const { site_id, ...plan } = JSON.parse(l); return { site_id: String(site_id), plan }; }).filter((p) => ids.has(p.site_id));
  console.log(`site plans: ${plans.length.toLocaleString()}`);
  for (let i = 0; i < plans.length; i += BATCH) {
    const { error } = await sb.from("site_plans").upsert(plans.slice(i, i + BATCH), { onConflict: "site_id" });
    if (error) throw new Error(`plans batch at ${i}: ${error.message}`);
    process.stdout.write(`\r  ${Math.min(i + BATCH, plans.length).toLocaleString()} / ${plans.length.toLocaleString()}`);
  }
  console.log("\ndone");
}
main().catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
