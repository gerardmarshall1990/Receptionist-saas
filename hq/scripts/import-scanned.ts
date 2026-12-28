/**
 * Load the full scanned set (every parcel the scanner looked at, any verdict) into public.scanned_sites, for the
 * search box's "not on the list" lookup and the admin override.
 *
 *   npx tsx scripts/import-scanned.ts --ref <project-ref>   through the Supabase Management API (SQL), with a personal access
 *                                                   token in SUPABASE_ACCESS_TOKEN (or injected by a proxy)
 *   npx tsx scripts/import-scanned.ts --db <postgres-url>   straight into a Postgres database (local / test)
 *   npx tsx scripts/import-scanned.ts                       service-role key from hq/.env.local (supabase-js)
 * Options: --dir <scanner output dir> (default ../granny-site-finder/output), --limit <n> rows per file (testing),
 *          --hq <deduped csv> (default <dir>/auckland_tier1_tier2_deduped.csv).
 *
 * Reads <dir>/{henderson,west_auckland,north_shore,central_auckland,east_auckland}_leads.csv and
 * south_auckland_leads.csv(.gz). Henderson is a subset of West Auckland: a parcel in more than one file is kept
 * once, preferring the row whose tier matches the HQ list (the deduped CSV loaded into `sites`), else the first
 * file's row; its area is the HQ list's area when it is on the list.
 * South Auckland's file is the older 70 m² run; that is fine here because a South parcel that qualifies at 65 m² is
 * already in `sites`, which search looks at first; scanned_sites only answers "why isn't this one on the list?".
 *
 * Adds two reason codes for parcels that passed every rule but aren't Tier 1 / 2: NO_FIT (neither home fits) and
 * NOT_TIERED (a home fits but misses the Tier 2 placement checks). Area, zone, title type, SA2 and rent source text
 * go to scanned_texts once (~1,400 strings) instead of on every row. Upserts on site_id: safe to re-run.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { columnName, toValue } from "../lib/siteCsv";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const DIR = arg("--dir") ?? path.join(process.cwd(), "../granny-site-finder/output");
const HQ = arg("--hq") ?? path.join(DIR, "auckland_tier1_tier2_deduped.csv");
const REF = arg("--ref");
const DB = arg("--db");
const LIMIT = arg("--limit") ? Number(arg("--limit")) : Infinity;
const BATCH = 2000;
/** --skip N: resume an interrupted upload after the first N scanned_sites rows (the order is stable). */
const SKIP = arg("--skip") ? Number(arg("--skip")) : 0;

export const FILES: [string, string][] = [
  ["henderson_leads.csv", "Henderson"], ["west_auckland_leads.csv", "West Auckland"], ["north_shore_leads.csv", "North Shore"],
  ["central_auckland_leads.csv", "Central"], ["east_auckland_leads.csv", "East"], ["south_auckland_leads.csv", "South"],
];

/** scanned_sites columns; *_id / *_src are ids into scanned_texts */
export const COLUMNS = [
  "site_id", "address", "suburb", "area_id", "status", "tier", "lead_type", "reason_codes", "zone_id", "title_id", "sa2_id",
  "site_m2", "fits_3bed", "footprint_3bed", "crane_needed_3bed", "fits_2bed", "footprint_2bed", "crane_needed_2bed",
  ...["3bed", "2bed"].flatMap((p) => [`rent_${p}_lq`, `rent_${p}_median`, `rent_${p}_uq`, `bonds_${p}`, `rent_${p}_src`]),
  "lat", "lon",
] as const;
/** text columns stored once in scanned_texts: row key -> id column */
export const TEXT_COLUMNS: Record<string, string> = {
  area: "area_id", zone: "zone_id", title_type: "title_id", sa2: "sa2_id", rent_3bed_source: "rent_3bed_src", rent_2bed_source: "rent_2bed_src",
};

/** Streams CSV records (quoted fields, "" escapes, quoted newlines) from a file or .gz. */
export async function* csvRecords(file: string): AsyncGenerator<string[]> {
  let stream: NodeJS.ReadableStream = fs.createReadStream(file);
  if (file.endsWith(".gz")) stream = stream.pipe(zlib.createGunzip());
  let row: string[] = [], cur = "", q = false, pendingQuote = false, pendingCR = false;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    const text = chunk.toString("utf8");
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (pendingCR) { pendingCR = false; if (c === "\n") continue; }
      if (pendingQuote) {
        pendingQuote = false;
        if (c === '"') { cur += '"'; continue; }
        q = false;
      }
      if (q) { if (c === '"') pendingQuote = true; else cur += c; continue; }
      if (c === '"') q = true;
      else if (c === ",") { row.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r") pendingCR = true;
        row.push(cur); cur = "";
        if (row.length > 1 || row[0] !== "") yield row;
        row = [];
      } else cur += c;
    }
  }
  if (cur !== "" || row.length) { row.push(cur); yield row; }
}

/** One scanner CSV row -> a scanned_sites row, with the dictionary texts still as text (see TEXT_COLUMNS). */
export function scannedRow(head: string[], r: string[], area: string): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  head.forEach((h, i) => { const c = columnName(h); raw[c === "rules_status" ? "status" : c] = toValue(c, r[i] ?? ""); });
  const out: Record<string, unknown> = {};
  for (const c of COLUMNS) if (!c.endsWith("_id") && !c.endsWith("_src")) out[c] = raw[c] ?? null;
  for (const k of Object.keys(TEXT_COLUMNS)) out[k] = raw[k] ?? null;
  out.area = area;
  out.site_id = String(raw.site_id);
  out.tier = raw.tier || null;
  if (out.status === "pass" && !out.tier) {
    const codes = String(out.reason_codes ?? "").split("|").filter(Boolean);
    if (!codes.includes("FITS_IF_GARAGE_REMOVED")) codes.push(out.lead_type === "NO_FIT" ? "NO_FIT" : "NOT_TIERED");
    out.reason_codes = codes.join("|");
  }
  return out;
}

/** Swap the dictionary texts for their ids. */
export function withTextIds(r: Record<string, unknown>, ids: Map<string, number>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  for (const [k, col] of Object.entries(TEXT_COLUMNS)) { out[col] = r[k] == null ? null : ids.get(String(r[k])) ?? null; delete out[k]; }
  return out;
}
const textsOf = (rows: Iterable<Record<string, unknown>>) => {
  const set = new Set<string>();
  for (const r of rows) for (const k of Object.keys(TEXT_COLUMNS)) if (r[k] != null && r[k] !== "") set.add(String(r[k]));
  return [...set];
};

// --- executors -------------------------------------------------------------------------------------------------
type Exec = (query: string) => Promise<Record<string, unknown>[]>;
/** dollar-quoted literal with a random tag, so the JSON can never close it */
const lit = (json: string) => { const tag = "j" + crypto.randomBytes(6).toString("hex"); return "$" + tag + "$" + json + "$" + tag + "$"; };

async function managementApi(): Promise<Exec> {
  return async (query) => {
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
  };
}

async function postgres(url: string): Promise<{ exec: Exec; end: () => Promise<void> }> {
  const pg = (await import("pg")).default;
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  return { exec: async (q) => (await db.query(q)).rows, end: () => db.end() };
}

// --- main --------------------------------------------------------------------------------------------------------
async function hqTiers(): Promise<Map<string, { tier: string; area: string }>> {
  const m = new Map<string, { tier: string; area: string }>();
  if (!fs.existsSync(HQ)) { console.log(`  (no ${path.basename(HQ)}: duplicates keep the first file's row)`); return m; }
  let head: string[] | null = null;
  for await (const r of csvRecords(HQ)) {
    if (!head) { head = r; continue; }
    m.set(r[head.indexOf("site_id")], { tier: r[head.indexOf("tier")], area: r[head.indexOf("area")] });
  }
  return m;
}

async function main() {
  const hq = await hqTiers();
  const rows = new Map<string, Record<string, unknown>>();
  let read = 0;
  for (const [name, area] of FILES) {
    let file = path.join(DIR, name);
    if (!fs.existsSync(file) && fs.existsSync(file + ".gz")) file += ".gz";
    if (!fs.existsSync(file)) { console.log(`  skip ${name}: not found`); continue; }
    let head: string[] | null = null, n = 0;
    for await (const r of csvRecords(file)) {
      if (!head) { head = r; continue; }
      if (n++ >= LIMIT) break;
      read++;
      const row = scannedRow(head, r, area);
      const id = row.site_id as string;
      const onList = hq.get(id);
      if (onList?.area) row.area = onList.area;
      const prev = rows.get(id);
      if (prev && !(onList && row.tier === onList.tier && prev.tier !== onList.tier)) continue;
      rows.set(id, row);
    }
    console.log(`  ${path.basename(file)}: ${n.toLocaleString()} rows`);
  }
  console.log(`${read.toLocaleString()} rows read, ${rows.size.toLocaleString()} parcels`);

  let exec: Exec, end = async () => {};
  if (REF) exec = await managementApi();
  else if (DB) ({ exec, end } = await postgres(DB));
  else return viaClient([...rows.values()]);

  // repeated texts -> ids
  const texts = textsOf(rows.values());
  const have = new Map<string, number>(((await exec("select id, text from public.scanned_texts")) as { id: number; text: string }[]).map((r) => [r.text, Number(r.id)]));
  let next = Math.max(0, ...have.values()) + 1;
  const add = texts.filter((t) => !have.has(t)).map((t) => ({ id: next++, text: t }));
  if (next > 32767) throw new Error("too many distinct texts for a smallint id");
  for (let i = 0; i < add.length; i += 500)
    await exec(`insert into public.scanned_texts (id, text) select id, text from json_populate_recordset(null::public.scanned_texts, ${lit(JSON.stringify(add.slice(i, i + 500)))}::json) on conflict do nothing`);
  for (const a of add) have.set(a.text, a.id);

  const cols = COLUMNS.map((c) => `"${c}"`).join(",");
  const upd = COLUMNS.filter((c) => c !== "site_id").map((c) => `"${c}" = excluded."${c}"`).join(",");
  const all = [...rows.values()].map((r) => withTextIds(r, have));
  for (let i = Math.floor(SKIP / BATCH) * BATCH; i < all.length; i += BATCH) {
    await exec(`insert into public.scanned_sites (${cols}) select ${cols} from json_populate_recordset(null::public.scanned_sites, ${lit(JSON.stringify(all.slice(i, i + BATCH)))}::json)
                on conflict (site_id) do update set ${upd}`);
    process.stdout.write(`\r  scanned_sites ${Math.min(i + BATCH, all.length).toLocaleString()} / ${all.length.toLocaleString()}`);
  }
  console.log();
  await exec("analyze public.scanned_sites");
  const [t] = await exec(`select count(*)::int as parcels, count(*) filter (where status = 'pass')::int as pass,
      count(*) filter (where status = 'likely')::int as likely, count(*) filter (where status = 'review')::int as review,
      count(*) filter (where status = 'fail')::int as fail,
      pg_size_pretty(pg_total_relation_size('public.scanned_sites')) as size from public.scanned_sites`);
  console.log("database now:", t);
  await end();
}

async function viaClient(rows: Record<string, unknown>[]) {
  const { serviceClient } = await import("./_env");
  const sb = serviceClient();
  const { data: existing, error: e1 } = await sb.from("scanned_texts").select("id,text");
  if (e1) throw new Error(e1.message);
  const have = new Map<string, number>((existing ?? []).map((r: { id: number; text: string }) => [r.text, r.id]));
  let next = Math.max(0, ...have.values()) + 1;
  const add = textsOf(rows).filter((t) => !have.has(t)).map((t) => ({ id: next++, text: t }));
  for (let i = 0; i < add.length; i += 500) {
    const { error } = await sb.from("scanned_texts").upsert(add.slice(i, i + 500), { onConflict: "id" });
    if (error) throw new Error(error.message);
  }
  for (const a of add) have.set(a.text, a.id);
  for (let i = 0; i < rows.length; i += 1000) {
    const { error } = await sb.from("scanned_sites").upsert(rows.slice(i, i + 1000).map((r) => withTextIds(r, have)), { onConflict: "site_id" });
    if (error) throw new Error(`batch at ${i}: ${error.message}`);
    process.stdout.write(`\r  scanned_sites ${Math.min(i + 1000, rows.length).toLocaleString()} / ${rows.length.toLocaleString()}`);
  }
  console.log("\ndone");
}

if (process.argv[1] && /import-scanned/.test(process.argv[1])) main().catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
