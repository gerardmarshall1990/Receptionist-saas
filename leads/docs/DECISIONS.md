# Decisions log

Newest first. One entry per decision that someone might later ask "why?" about.

## 2026-11-22 — Saved pages are compacted so the whole US crawl fits

User: "go ahead as many as possible. once usa done tell me." The disk floor stopped the crawl at 221k of 462k sites.
- **What's dropped:** saved pages lose `<style>` bodies and inline `<script>` bodies. A script keeps a marker
  listing any configured signature it contained. Tags, attributes, comments and visible text are untouched.
- **Measured on 1,200 random pages (517 sites):** 57-59% smaller, **zero** differences in extracted signals,
  emails, phones or flags. The first attempt (also stripping comments and whitespace) changed 24 sites, so those
  are kept.
- **Result:** 16.4 GB -> 6.1 GB of existing pages. New pages are compacted when saved (~28 KB per site), so the
  remaining ~240k US sites need about 7 GB.
- **Cost:** a widget signature added to config later can't be found inside inline scripts of already-compacted
  pages (script `src` URLs are kept, so domain signatures still work). That case needs a re-crawl.
- **Bug found on the way (v13):** the signature "text us" matched CSS like "body text use the full column" and
  marked sites as having a chat widget. Word signatures now match whole words only.

## 2026-11-21 — Stage 7 database build starts before the pilot readout

User: "go ahead as per most efficient route. I need to see list pretty soon so keep going until done as per my
specs." Building the database is open data and $0, so it goes ahead now; decisions about **calling** at scale
still wait for the pilot1 readout.
- **All 7 categories, US:** 930,691 raw -> 725,895 kept and loaded. The reload found 530 existing rows that the
  wider build reclassifies (306 now visible as chain locations, 224 duplicates). Rows nothing references are
  removed; rows referenced by pilot1 or exports are kept and flagged `not_in_latest_build`, which the gate blocks.
- **Best-first crawl:** priority = category value + usable unshared phone + independent; a site with no usable
  phone goes last because it can never become an exportable lead.
- **Disk bounds the crawl here:** saved pages take ~78 KB per site, about 35 GB for all 447k new sites, against
  ~20 GB free. The loop stops at 6 GB free, so this container covers roughly the best 150k sites. The rest needs
  a lasting host (or dropping saved HTML after extraction, which would end re-extraction when rules improve).
- **Incremental extraction:** only sites crawled since their last pass (or extracted by an older version), in
  batches, so cost tracks new sites rather than the whole crawl.
- **The lead list is published as a private claude.ai page** from each gated export, so it can be seen without
  hosting the explorer.

## 2026-11-21 — Experiment records are committed to git

The container (and its Postgres) is ephemeral, and pilot1's frozen assignment must outlive it. `experiments/<name>/`
holds the minimum to reproduce it: Overture source IDs (stable within the pinned release), arm, call order, seed,
params, config hash, and call outcomes without free-text notes. No names, phones or emails. This is a narrow
exception to "never commit data": it is the experiment's record, not bulk data. `restore` re-creates the
experiment on a fresh database and re-applies opt-outs logged as `do_not_call`. Callers work from the call list,
not the repo; the arm column in the snapshot is not shown to them. The full suppression table still lives only
in Postgres until there is a lasting host.

## 2026-11-21 — Stage 6 (pilot experiment)

User took the recommended option on all four:
- **Control = random draw from the whole callable universe**, using no score information. Its phones may be
  `unverified` (listed by Overture, not confirmed on the site). This is a deliberate exception to the Stage 5
  phone bar, for the comparison only; it's on the needs-counsel list. Safety rules still apply.
- **2 arms x 1,000**, same category quotas in both arms, assignment frozen by a database trigger before any call.
- **No openers in pilot1** (one variable at a time: targeting first, script later).
- **Outcomes by generic CSV import**; `do_not_call` becomes a permanent suppression.
- Website dropped from the call list after seeing that ~22% of control leads have none: it would unblind callers.
- Verdict rule fixed in advance: no winner below 300 dialled per arm, a winner only at p < 0.05.

## 2026-11-20 — Stage 5 (compliance gate + export)

User chose the recommended option on all four ("best, most efficient and purposeful"):
- **Phone bar = `likely`** (listed by Overture AND on the business's own site). Nothing can reach `verified`
  without a paid line-type lookup, which we don't do. Exported with `line_type: unknown`, stated honestly.
- **Calling mode = human.** An AI-voice mode exists in `config/compliance.yaml`; switching to it blocks every
  record whose line isn't a confirmed landline (FCC 2024: AI voices are "artificial voice" under the TCPA).
- **Export = files + explorer download** (Parquet + CSV + manifest under `data/exports/`, audit rows in
  `exports`/`export_items`). The main API has no `leads` table yet; adding one is a separate, cross-app change.
- **Openers = $0 rule-based**: the category template for the lead's strongest stored reason. Templates that need
  `{evidence}` are skipped (we never paraphrase evidence). No strong reason -> `opener: null`.
- **DNC = recorded, not checked** (`dnc_unchecked` warning on every row). A switch makes it a block. The FTC
  registry needs an org account; counsel decides.
- Also blocked: shared phone, listed phone not on their site, website mismatch, toll-free/foreign/fake numbers,
  emails not from their own site, unknown sources/licenses, any suppression match (re-read at write time).
- **Extractor v7** (found in the export hand check): ~7% of site emails had phone digits or words glued on
  ("664-2498info@x.com", "info@x.comoffice") because page text joined adjacent elements. Page text now keeps
  element boundaries; text emails must be whole tokens on a real TLD. Bad matches are dropped, never repaired.

## 2026-11-20 — Stage 4 (rule-based scoring)

- **Rules only, no LLM yet** (user chose; the T3 LLM check needs an Anthropic key in an env var). $0 per record,
  233,798 businesses scored in ~75 s; scales linearly to 3M.
- **Precision gate passed** before weighting: fresh blind sample of v5 hits, every signal >= 89% (hiring 8/9,
  everything else 100% in the sample; leave_message 45/46 from the full review).
- **Weights follow evidence strength**: voicemail-on-own-site 10, hiring front desk 8, phone-only booking 6,
  limited hours 3, single number 2, 24/7 claim 2, no booking / no chat 1 (those are on 50-80% of sites).
- **Tier A cut-off 80 -> 70** after measuring: 95th percentile total among crawled pilot leads = 69.7, so the
  spec default put only 0.8% in A. A >= 70 is ~top 5%. Refit all cut-offs from outcomes in Stage 8.
- **Every score is explainable:** `scores.components` lists every point added or removed.

## 2026-11-19 — Stage 3 redirected: no paid phone lookups; live Google reviews instead

- **No Twilio (user decision).** Phones stay at `likely` at best (Overture + own website agree). Consequence:
  line type (mobile vs landline) is unknown, which Stage 5's AI-voice rules need; revisit there.
- **No scraping of Google Search/Maps or social sites** (spec section 7 and those sites' terms).
- **Google reviews via the official Places API, live only.** Policy read 2026-11-19: place IDs may be stored
  indefinitely; review text and other Places content may not be copied/stored, and content may not be derived
  from it. So the explorer fetches rating + up to 5 reviews (Google's relevance pick) when a user clicks, shows
  them with attribution, highlights phone-pain phrases, and stores only the place ID. Nothing feeds scoring.
- **Why not batch review mining for the 3M:** ~$25 per 1,000 businesses for 5 mostly-positive reviews each, plus
  unresolved terms on storing derived signals. Batch use only if counsel approves derived signals.
- **Reviews on businesses' own sites** were measured instead (free): 3,907 sites show reviews, only 8 mention
  unanswered calls, and those praise the business vs competitors. Useful as sales-pitch language, not as lead pain.
- **Cost control:** IDs-only Text Search, then one Place Details call (Enterprise + Atmosphere SKU, $25 per 1,000,
  first 1,000/month free) reserved against `api_usage`; `google_places_monthly_cap` defaults to the free 1,000.
  Matches must agree on phone, or on name + ZIP/street number; otherwise "no confident match", nothing stored.

## 2026-11-19 — Stage 2 (crawl + signals, pilot)

- **Bot identity:** `FrontdeskLeadsBot/0.1`, no contact link (user chose not to publish one).
- **Unit of work = website**, not business: 20k pilot businesses -> 15,399 sites; shared sites crawled once.
- **HTML is kept** (gzipped Parquet, gitignored) so rules can be fixed and re-extracted without re-crawling.
  At 3M scale that is TBs: store extracted text/features only, or object storage (decide in Stage 7).
- **Conservative block rules:** 403/429, 202 and other non-404 4xx on a page = blocked (WAFs answer bots that
  way); challenge = marker in <title>, or in the body of a near-empty page only (reCAPTCHA in a contact form is
  not a block). 19 sites from the first batch reclassified error -> blocked when this was found.
- **Playwright not used.** JS-only sites are flagged `thin_homepage` and measured; decide later if worth it.
- **Precision loop:** v1 -> v3 after two blind hand reviews (see stage2-precision.md). Biggest catches:
  "answering service" disqualified businesses that say they *don't* use one (negation); "leave a message"
  fired on web-form labels; "independently owned and operated" is a franchise disclaimer, not independence.
- **New caution flag `promises_live_answer`:** sites that sell on "a real person always answers". Not a
  disqualifier, but likely a weaker fit for an AI receptionist; Stage 6 outcomes will tell.
- **Phone corroboration:** Overture phone also on the business's own site -> agree_count 2, status `likely`.
  `verified` stays reserved for the paid line-type lookup (Stage 3), per spec section 6.
- **Two crawl workers** ran in parallel to finish the pilot in time; politeness is per site and unaffected.
- **Pacing tightened after the pilot crawl:** the pilot was paced start-to-start (>= 2 s between request starts,
  like Scrapy's download delay), so a slow response could be followed quickly by the next request. Found when
  the report measured finish-to-finish gaps of 0.04 s (no site was ever fetched by two workers: 0 cross-run
  pairs). From now on: >= 2 s of idle time after each response, request start times are stored, and the report
  and an end-to-end test measure that gap. The 33,443 pilot pages can't be re-measured this way.

## 2026-11-19 — Stage 1b (lead explorer UI)

- **Stack:** FastAPI + plain HTML/CSS/JS served by the same process, inside `leads/`. No build step, no CDN.
- **Scale:** keyset (cursor) paging; one index per sort; (state|category, score) indexes; trigram search; exact
  counts up to 50k, labelled planner estimate above; counts/facets cached 60 s (cleared on suppress); facet queries
  run concurrently. A single GROUPING SETS facet query was measured and rejected (slower: no parallel hash agg).
  Result at 3M rows: every call p95 < 300 ms (worst 181 ms), `docs/reports/explorer-benchmark.md`.
- **"Callable now"** is computed in Python per (category, time zone) and matched in SQL (was 3.4 s per-row).
- **Suppress** is the only write: business id + every phone + every email (+ optionally the domain), permanent.
  State-changing calls must be JSON (blocks cross-site form posts); token cookie is HttpOnly + SameSite=Strict.
- **No export** in the UI until the Stage 5 compliance gate (spec section 7).
- **All 233,798 kept businesses** can be loaded (`load --all`); loading is set-based (COPY), ~70 s.
- **`reasons` table** (spec section 3) created now so the UI contract exists before Stage 2 writes to it.
- Hosting is not decided: this container's Postgres is reset on restart. Plan hosting separately.

## 2026-11-19 — Stage 1 (universe pilot)

- **Source:** Overture Maps Places, release `2026-11-18.0` (pinned in `global.yaml`), read straight from the public
  bucket over HTTPS: only the needed columns, and only the 7 of 16 files overlapping the US. No bulk download.
- **OpenStreetMap deferred to Stage 3** (approved): a US extract is ~10 GB and in the pilot it would only add a
  second phone source.
- **Sample:** stratified random across the whole US (plumbing 8k, HVAC 6k, dental 6k), deterministic seed `stage1-v1`.
  The full extract stays in Parquet; only the sample goes to Postgres.
- **Primary code only.** Places are matched on `taxonomy.primary`, not `alternates`. The census report shows the
  alternates ceiling; for the pilot codes it's small.
- **Locations, not cities.** Chains and multi-location businesses are counted by distinct ZIPs. Counting cities missed
  chains concentrated in one metro (Absolute Dental, ~40 sites in Las Vegas).
- **Dedupe keys:** same phone (unless > 3 listings share it), same website + ZIP, same name + ZIP (not for generic
  names). An earlier "same website + city" key merged separate locations of one chain into one record; replaced.
- **Phone agreement starts at 1.** Overture records provenance per record, not per field, so the cross-check
  (`agree_count`) gets real values in Stage 2/3 (website, lookup). The record's contributing datasets are stored as
  `source_datasets`.
- **Emails from Overture are `source_listed`**, never exportable as-is. Only `business_site` emails (found on the
  business's own site in Stage 2) can be.
- **`.gov` "websites" are dropped, not excluded.** Plumbers often list their state license page; excluding them
  threw away real businesses.
- **Chain patterns match the start of the name.** Matching anywhere excluded "Twin Aspen Dental", "New Castle Dental",
  "Tim Ferguson Plumbing". Generic-sounding brands are left to the domain rule.

## 2026-11-19 — Stage 0

- **Location.** The engine lives in `leads/` inside the `Receptionist-saas` repo, not a separate `frontdesk-leads`
  repo (the spec's name), because this session can only reach this repo. It's self-contained (own Python project,
  own Postgres DB `frontdesk_leads`, no imports from the TypeScript app), so it can move out later unchanged.
- **Models.** Scoring (T3, top ~10%): `claude-haiku-5-5`, because the spec asks for a cheap model. Openers (T5, top ~1.5%):
  `claude-opus-5-5`, because the spec asks for a stronger model. Both are config values (`config/models.yaml`) and can be
  overridden by env vars. Sampling params (`temperature`) are rejected by the loader because the current API rejects them;
  `effort` is the control. Projected LLM spend at 3M universe is printed by `leads config validate`.
- **Roofing + restoration** share one config with subcategories (spec lists them together). Split if outcomes diverge.
- **Law** includes PI, family and criminal defense only, as the spec says. Immigration and estate are listed but `include: false`.
- **"Already solved" means exclude.** Only an answering service or AI receptionist disqualifies (spec §4). Online booking or chat
  only lowers pain.
- **Calling-hours guard rail.** 08:00-20:00 business-local, the stricter of federal and state rules. This is not legal advice.
- **Suppression is permanent at the DB level.** A trigger blocks UPDATE and DELETE.
- **Only `runs` and `suppression` tables in Stage 0.** The other spec §3 tables arrive with the stage that writes them.

## Requested, not yet scheduled

- **Interactive lead database UI** (asked 2026-11-19): your own UI to browse, filter, sort and drill into all leads
  (target 3M) with their score, tier, reasons, evidence, contact status and compliance status. This isn't a spec stage yet.
  Proposal: plan it as its own stage right after Stage 1, so it's built against real pilot rows and real column shapes.
  It needs server-side filtering and pagination plus the right Postgres indexes to stay fast at 3M rows. Scope to be
  agreed before it's built.

## 2026-11-22: Stop the US crawl at the low-value tail
- The last ~72k queued sites were almost all auto repair (the lowest-value niche) plus retries of
  failed sites. Dead domains (connect errors) are now final; only transient failures (proxy, timeout,
  5xx) were retried. `CRAWL_UNTIL` gives the pipeline a hard stop.
- Each refresh wrote a full export (~120 MB of files plus ~580 MB of `export_items`).
  `leads export prune --keep N` drops the items and files of old CLI exports and keeps their header
  rows and manifests. Explorer exports are never pruned.
- The final version pass uses `crawl extract --tiers A,B`. Rule fixes since v13 almost only remove
  false positives, so they can only move leads that are already exportable. Re-extracting every site
  would take ~2.6 h of CPU for a near-identical list; a full pass can still run later.

## 2026-11-30: Tier 1 niche pilot
- Ten niches, about 5k rows each: locksmith, towing, garage door, pest control, septic, chiropractic,
  veterinary, and law immigration/estate/bankruptcy. They load as `niche_batch = tier1-pilot` with
  `universe load --add`, which never deletes, flags or updates existing rows. A later core load can't flag
  the batch either.
- Pilot leads pass the same gate checks, but their status is `pending`, never `pass` (compliance
  `pending_batches`). `export run` never writes them. `export merge` writes the core export's rows unchanged
  (content hash verified) plus the batch rows with `niche_batch`. Merged and base exports are `protected`
  from prune.
- Owner (2026-11-30): no extra DNC check for the existing 83k; include chiropractic.
- Orthodontics, water heaters and drain cleaning were already covered (dental/plumbing), so they add no rows.
- Precision grading ran on pilot sites (v16 → v19). `new_patients_welcome` graded 20/20 and gets weight 5.

## 2026-12-20: Dial bands, 8 GB PC mode, Tier 2 order
- Exports tag every lead with `dial_band`:
  - `1-strong` = voicemail text, hiring a receptionist or phone-only booking;
  - `1-hours` = limited hours is the only pain signal;
  - `2` = weak signals only. These go to `band2_weak_signals.*`, any tier, clean and with a confirmed phone.
- Call outcomes are stamped with the band of the newest export at or before the call, so conversion is
  measured per signal.
- Band 2 is a test arm: about 10% of daily dials, with a verdict after about 300 connects per arm
  (`config/experiment.yaml: dial_plan`).
- Directory and locator domains (yp.ca, pj.ca, pagesjaunes.ca, banner-network locators) mean "no own
  website", not "chain". Canada gained 1,334 kept businesses.
- The engine runs on the owner's 8 GB Windows PC until the server is ready, in low-memory mode
  (`deploy/docker-compose.pc-8gb.yml`, `LOWMEM=1`):
  - the US is built one niche at a time;
  - 2 crawl workers;
  - the crawl pauses during refreshes (`PIPELINE_MODE=serial`);
  - extraction uses 2 workers in batches of 2,000 sites;
  - Postgres gets a small memory budget.
- Tier 2 order: physio, property management, med spa, landscaping; then insurance as a small captive-agent
  pilot. Movers dropped. The Adzuna fresh-hiring feed stays in the plan.

## 2026-12-21: pilot1 dropped; Google Cloud VM is the engine

- **pilot1 dropped (owner).** It had no call outcomes, and 8 of its 2,000 frozen leads are not in the
  current build (newer dedupe/location rules), so it can no longer be restored. Real call outcomes per
  dial band (outcomes carry the band of the export at call time) replace it. `run_all.sh` and
  `deploy/rebuild.sh` no longer restore it; its record stays in git history (`git show 1b3f47f:leads/experiments/pilot1/`).
- **The engine runs on a GCP VM** (`alphacall-leads`, e2-standard-4 Spot, us-east1-b), set up by
  `deploy/gcp/`: systemd starts Postgres (Docker, localhost), the pipeline and the explorer on boot; an
  hourly instance schedule starts the VM again after a Spot stop. It is the only engine: nothing else
  pushes to the branch.

## 2026-12-24: Incremental refresh

- At 3.4M businesses on the VM's standard (HDD) persistent disk (~110 random reads/s), a full refresh
  took over a day: score 9 h 55 min and the gate over 9 h, each rewriting millions of rows through
  19 indexes on `businesses`; every export also re-read every business and re-audited ~3M Band 3 rows.
- Every 20-minute refresh is now incremental (owner): `score run --incremental` scores businesses
  changed since its last run; `export run --incremental --store-status` re-gates only businesses
  changed since the previous export, merges them into that export's cached gate results
  (`data/exports/.cache`), and runs dedupe, locations and the write-time suppression check over the
  whole list, so the files equal a full export's. It also stores the browsing status of the
  re-gated rows. The end of each crawl wave runs one full pass (score, `compliance check`,
  `export run --rebuild-cache`).
- The audit stays complete per business: an incremental export writes `export_items` only for rows
  whose entry changed, and `removed` for a business no longer handed out. Outcome stamping already
  reads each business's newest audit row with a record. `export prune` keeps audit rows until a newer
  full export exists.
- Score no longer rewrites every `reasons` row on each run (only weights that differ).
- A faster disk (pd-balanced) would cut every step further; that is the owner's call (cost).

## 2026-12-28: Export memory, atomic export folders

- The first full export at the end of US wave 1 (2.7M gated rows: 1.8M Band 3, 845k Band 2) was
  killed by the kernel at 12.9 GB (the VM has 16 GB). It had written Band 1 and Band 2, not Band 3,
  the audit or the cache; the folder looked like an export and the status page read Band 3 as 0.
- Exports are now written into a hidden `.partial-*` folder and get their real name only as the
  export commits; nothing reads a partial folder and `export prune` deletes it after a day.
- Less memory: only records that gain locations are copied (not every Band 1/2 record), the Band 3
  dedupe key map is freed after use, CSVs and the gate cache are written in batches.
- The VM gets an 8 GB swap file as a safety net.

## 2026-12-28: Crawl error retry pass after the US waves

- Owner: after US wave 3, re-crawl sites whose crawl errored (not robots or blocks), slower and with
  a longer timeout, at most 2 extra tries per site; report recovered sites and new Band 1 leads.
- At the end of wave 1, 532,760 sites were `error` and most had been tried once: crawl workers stop
  when no site is `pending`, so errors due a retry were rarely re-claimed. 446,718 are transient
  (connect/timeout/read/protocol errors, 5xx); a DNS sample of the largest group (robots.txt
  ConnectError) found 73% of hosts no longer exist and 18% reachable now (load on our resolver at
  96 sites at once is the likely cause).
- Retried: those transient errors. Never retried: robots.txt 401/403/429 and every block (spec
  section 7), 404/410, "not HTML", redirect loops, bad URLs. Hosts that don't resolve (NXDOMAIN) are
  retired without a request (`detail = 'dns: no such domain'`).
- Settings: 3 workers x 16 sites (main crawl 3 x 32), 4 s per-site delay (2 s), 40 s timeout (15 s);
  pass 2 an hour after pass 1, only for sites that failed again (`crawl_sites.error_retries`).
- Runs inside `pipeline.sh` at the end of the wave 3 crawl, before its full pass (keyed on
  run_max.sh's markers: the running run_max.sh can't take a new phase without a restart). Report:
  `docs/reports/error-retry.md` (counts only); new Band 1 = Band 1 in the export after the retry,
  on recovered sites, minus those already Band 1 when pass 1 was queued.

## 2027-01-02: Export memory, round 2 (Band 2 spooled, hashed list keys)

- **Why:** from 2026-12-30 16:52 to 2026-12-31 18:10 every export was OOM-killed (11 kills, 14.4-15.5 GB
  anon RSS), which also took down the whole pipeline service each time; no export landed after
  2026-12-30 06:53. Measured on the export cache: a Band 2 candidate cost ~8.5 KB in memory (record,
  probe, list keys as tuples of strings), x 1.44M Band 2 rows = ~12 GB.
- **Fix:** Band 2 records are spooled to Parquet as they stream past (like Band 3) and written one batch
  at a time (dedupe, locations, suppression, files, audit); only a slim candidate (~1.4 KB) stays in
  memory. Dedupe keys are 64-bit hashes (kind in the low 2 bits; collision odds ~1 in 10^6 per export).
  Audit hashes are ints. Export cache format v2 (adds band2.parquet): the first export after the change
  is a full one.
- **Monitoring:** every whole-universe export writes its peak RSS/swap to `data/.export-mem.json`
  (sampled every 30 s, so an OOM-killed run leaves its last size); status.md shows it and alerts when
  the last export is over 24 h old.
