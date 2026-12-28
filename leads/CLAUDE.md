# Frontdesk leads engine

Builds a database of small businesses most likely to buy **AlphaCall**, the AI receptionist (**$299/mo**). Every exported
lead has verified contact data, a score, and "why this lead" reasons that cite stored evidence.

Read first: `docs/MASTER-SPEC.md` (the spec), `docs/ICP.md` (who we target), `docs/DECISIONS.md` (why things are the way they are).

## Operating principles (non-negotiable)

1. **Quality over quantity.** Every exported lead needs a verified phone, a score, and reasons that cite stored evidence.
   No fabrication. No guessed emails (only addresses published on the business's own site).
2. **Efficiency: cheap and wide first, expensive and narrow last** (spec §2 funnel). Never run an LLM or per-record paid API
   on the full universe. Cache everything (LLM calls by content hash). Jobs are idempotent and resumable. Every run has a hard
   cost cap. Report projected cost before any large run.
3. **Conversion engineering.** Find the biggest leak in the funnel, fix that first, change one variable at a time, measure
   outcomes. Score = Pain x Value x Reachability x Fit; zero reachability or fit = dead lead.
4. **Compliance and terms are hard gates.** Respect robots.txt, site terms, rate limits and source licenses. Stop on blocks; never
   evade bot protection. **Never scrape Google Search/Maps pages.** Suppression is permanent.

## Workflow

One stage at a time (spec §9): explore -> plan -> **wait for approval** -> implement with tests -> verify -> report
(done / tested / untested / gaps / open questions) -> **wait for "verified"**. Commit after each green stage. Ask before adding scope.

Current status (2026-12-20): **$0 cloud mode.** Everything runs in this cloud workspace via
`scripts/run_all.sh`, best first:
1. US rebuild (core + Tier 1);
2. crawl, with pages pruned after extraction;
3. Canada fixes;
4. Tier 2 + insurance pilot;
5. crawl.

Then `scripts/run_max.sh` (owner, 2026-12-21: maximum database, filter at dial time): 46 categories
(`scripts/gen_max_categories.py`), US waves 1-3, then Canada, then Australia (UK held for CTPS); bands 1/2/3 on
every lead; Band 3 in `band3_no_signal.parquet`; Drive CSVs via `scripts/drive_slices.py` (folder "AlphaCall
Leads"): each refresh goes in a new dated subfolder ("AlphaCall Leads/<YYYY-MM-DD>/<country>/Band N"),
uploads only, NEVER trash or replace Drive files (owner clears old folders). The VM uploads to its own folder "AlphaCall Leads (VM)" (rclone, drive.file scope). Disk stop: `data/.max-DISK-STOP` means stopped for the owner, nothing deleted.
**Since 2026-12-21 the engine is the GCP VM `alphacall-leads`** (the only engine; nothing else pushes this branch):
systemd units in `deploy/gcp/` start Postgres, the pipeline and the explorer on boot; don't use `resume.sh` there
(`systemctl status alphacall-pipeline`, `deploy/gcp/README.md`). pilot1 is dropped (DECISIONS 2026-12-21).
**Old cloud workspace only: after a restart, `leads/scripts/resume.sh`** (progress:
`tail -f leads/data/run.log`; finished phases: `data/.phase-*`). Don't edit `config/` while phase 1 or 4 is
building: the built-file name carries the config hash. Stages 0-6 verified; Tier 1 verified; Canada built.
Reports: `docs/reports/stage1-pilot-*.md`, `explorer-benchmark.md`, `stage2-crawl-pilot.md`, `stage2-precision.md`,
`stage4-scoring-pilot.md`, `stage5-export.md`, `stage6-pilot-setup.md`, `stage6-readout-pilot1.md`,
`stage7-scale-out.md`, `tier1-universe.md`, `tier1-pilot.md`.
Niche batches: `universe load --add --batch <name>`, `crawl run --batch <name>`, `crawl extract --batch <name>`,
`export merge --base <export> --batch <name>`, `scripts/niche_pilot_report.py <name>`.

## Commands

All commands run from `leads/`. Requires [uv](https://docs.astral.sh/uv/) and Python 3.12 (uv fetches it if missing).

```bash
# install (creates .venv from uv.lock)
uv sync

# local Postgres: either docker (port 5433) ...
docker compose up -d leads-db
# ... or an existing Postgres 16: create role `leads` (createdb) and DBs frontdesk_leads, frontdesk_leads_test,
# then point LEADS_DATABASE_URL / TEST_DATABASE_URL at it.
cp .env.example .env            # edit if your Postgres differs

# test (DB tests skip unless TEST_DATABASE_URL is set; each creates and drops its own database)
uv run pytest
TEST_DATABASE_URL=postgresql://leads:leads@localhost:5433/frontdesk_leads_test uv run pytest

# lint + format + typecheck (all must pass before commit)
uv run ruff check .
uv run ruff format --check .     # `uv run ruff format .` to fix
uv run mypy                      # strict

# run
uv run leads config validate     # validate all YAML, print categories, LLM cost projection, config hash
uv run leads db check            # connect to LEADS_DATABASE_URL
uv run leads db migrate          # apply pending migrations (idempotent)

# Stage 1: T0 universe from Overture (open data, $0). Default categories = config pilot_sample.
uv run leads universe plan       # what would be read/written (reads only cached file footers)
uv run leads universe pilot --dry-run
uv run leads universe pilot      # census -> extract -> build -> load -> report (each step idempotent)
uv run leads universe census|extract|build|load|report [--categories plumbing,hvac] [--force]
uv run leads universe load --all # every kept business (233k for the pilot categories), not just the sample

# Lead explorer (Stage 1b): http://127.0.0.1:8765/
uv run leads ui serve            # localhost only; set LEADS_UI_TOKEN to allow --host 0.0.0.0
uv run leads ui bench            # clones the DB to a throwaway *_bench DB at 3M rows, times the API,
                                 # writes docs/reports/explorer-benchmark.md (--reuse to skip re-cloning)

# Stage 2: polite crawl of the pilot's websites, then signals from the saved HTML ($0)
uv run leads crawl enqueue       # one queue row per website (sites shared by locations are crawled once)
uv run leads crawl run --dry-run
uv run leads crawl run --max-sites 1000 --minutes 60   # resumable; safe to run 2 workers in parallel
uv run leads crawl status
uv run leads crawl extract       # no network, incremental (new/changed sites); --full after changing rules
uv run leads crawl report        # docs/reports/stage2-crawl-pilot.md (incl. 100-hit review sample)
uv run leads crawl compact       # shrink saved pages ~58% (new pages are saved compacted already)
uv run leads crawl retry-queue --pass 1   # error retry pass: re-queue transient errors (DNS-checked;
                                 # max 2 passes); scripts/retry_errors.sh runs it at the end of US wave 3
uv run leads crawl retry-report  # recovered sites + new Band 1 leads -> docs/reports/error-retry.md

# Stage 7: scale-out loop (best-first crawl rounds -> extract -> score -> gate -> export; resumable)
uv run leads universe load --all --categories plumbing,hvac,electrical,roofing_restoration,dental,law_small,auto_repair
uv run leads crawl enqueue --all # every loaded website, prioritised
scripts/pipeline.sh 20 6         # crawl continuously; refresh extract/score/gate/export every 20 min;
                                 # crawl stops below 6 GB free disk

# Stage 4: rule-based score (Pain x Value x Reachability x Fit) from stored signals ($0, idempotent)
uv run leads score run           # writes scores (+ itemised components) and businesses.score/tier
uv run leads score run --incremental   # only businesses changed since the last score run

# Stage 5: compliance gate + export ($0). Rules: config/compliance.yaml (versioned; counsel reviews)
uv run leads compliance check    # gate every scored lead; stores pass/blocked + reasons for the explorer
uv run leads export run --dry-run   # counts only
uv run leads export run --incremental --store-status   # re-gate only changed businesses (cache:
                                 # data/exports/.cache); --rebuild-cache = full pass that rebuilds it
uv run leads export run [--categories plumbing] [--states TX,FL] [--limit 500]
                                 # -> data/exports/<stamp>-<id>/{leads.parquet,leads.csv,manifest.json}
uv run leads export list
uv run leads suppress add --type phone_e164 --value "(512) 555-0100" --reason "asked not to be called"
uv run leads suppress import optouts.csv --source "crm"   # columns: match_type,match_value[,reason]

# Stage 6: pilot experiment (scored vs random unscored list). Defaults: config/experiment.yaml
uv run leads experiment create pilot1 --seed "pilot1-2026-11-21"   # picks + FREEZES both arms
                                 # -> data/experiments/pilot1/{call_list.csv,PROTOCOL.md,outcomes_template.csv}
uv run leads experiment call-list pilot1   # refresh: drops anyone suppressed since
uv run leads outcomes import calls.csv --experiment pilot1 --source dialer   # one row per attempt
uv run leads experiment readout pilot1     # docs/reports/stage6-readout-pilot1.md
uv run leads experiment list
uv run leads experiment snapshot pilot1    # experiments/pilot1/ (auto after create + every import): COMMIT IT
uv run leads experiment restore pilot1     # fresh DB (same Overture release loaded): re-creates arms + outcomes

# browser test (needs node + playwright; runs inside pytest when TEST_DATABASE_URL is set)
LEADS_E2E_SCREENSHOTS=/some/dir uv run pytest tests/test_explorer_e2e.py -s
```

Stage 1 data flow (all under `data/`, gitignored):
`raw/overture/<release>/manifest.json` (file bboxes) -> `census_*.parquet` -> `extract_US_<codes-hash>.parquet`
-> `derived/stage1/<release>/built_US_<cats>_<config-hash>.parquet` (EVERY input row, with `exclusion` / `dup_of`)
-> Postgres `businesses`/`phones`/`emails` (pilot sample only). A config change gives a new config hash, so a new
built file; nothing stale is reused. A first census + extract reads ~2 min from Overture's public bucket.

One-liner before every commit:
`uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest`

## Layout

```
config/global.yaml            release pin, calling-hours guard rail, exclusions, vendor names, chain/dedupe
                              thresholds, directory/platform domains, pilot sample sizes, watch list
config/scoring.yaml           dimension weights, tiers, funnel fractions, signal weights, prescore points
config/compliance.yaml        export gate: per-country rules, calling mode, DNC switch, needs_counsel list
config/experiment.yaml        pilot design: arm size, scored tiers, attempts, primary metric, alpha/power
config/models.yaml            LLM model names, effort, prices, token estimates (cost projection)
config/categories/*.yaml      one file per category (file name == slug)
src/leads_engine/settings.py  env-based runtime settings (LEADS_* vars, .env)
src/leads_engine/config_loader.py  strict pydantic validation of config/ + config hash
src/leads_engine/signals.py   the ONLY list of signal names; config/reasons/openers must use these
src/leads_engine/log.py       structlog JSON logging; bind_run(run_id, stage) at job start
src/leads_engine/db.py        Postgres connect + migration runner; DuckDB for Parquet
src/leads_engine/cli.py       `leads` command (+ universe_commands.py)
src/leads_engine/runs.py      every job records a `runs` row; hard budget stop
src/leads_engine/crawl/       fetcher.py (one site, politeness), runner.py (queue + Parquet page store),
                              html.py (parse), extract.py (signal rules), store.py (DB writes), report.py,
                              compact.py (page compaction + the one signature-matching rule)
src/leads_engine/explorer/    app.py (FastAPI API + auth/CSP), queries.py (whitelisted SQL, keyset paging),
                              facts.py (Stage 1 facts, call windows), bench.py, static/ (no-build UI)
src/leads_engine/compliance/  gate.py (pure gate), openers.py ($0 openers), export.py (contract, files, audit)
src/leads_engine/experiment/  stats.py (pure), assign.py (arms + blinded call list), outcomes.py (import),
                              readout.py (verdict + report)
src/leads_engine/scoring/     prescore.py (pure score + components), run.py (stream, COPY, MERGE)
src/leads_engine/universe/    overture.py (remote read), normalize.py (pure), build.py (exclude/chain/dedupe/
                              sample), load.py (Postgres upsert), report.py, pipeline.py (paths + steps)
migrations/NNN_*.sql          applied in order, each in a transaction, tracked in schema_migrations
experiments/<name>/           committed experiment record: source IDs, arms, outcomes (no contact data, no notes)
data/                         raw/derived bulk files (Parquet). Gitignored. Never commit data.
```

## Rules for changing things

- **Model names are config, never hardcoded.** Change `config/models.yaml` or set `LEADS_SCORING_MODEL` / `LEADS_OPENER_MODEL`.
  An env override changes the model but not the prices used for projection, so update the YAML prices too when you switch models for real.
- **Config changes:** bump `version` in that file. `config_hash` changes automatically and every run records it.
- **New signal:** add it to `signals.py` first (with dimension, tier, opener_eligible), then reference it in config.
- **New category:** add `config/categories/<slug>.yaml`, keep ranks 1..N with no gaps, and remove it from `watch_list`.
- **Safety defaults:** `LEADS_DRY_RUN=true` and `LEADS_RUN_BUDGET_USD=0` by default. A run spends money only when both are changed.
- **Secrets** go in env vars only (never YAML, never git). Add them in the stage that first needs them.
- **Migrations** are append-only: never edit an applied file; add a new numbered one.
- **Chain rules:** `chain_name_patterns` match the START of the normalized name; `chain_name_contains` match anywhere.
  Don't add generic-sounding brands ("Gentle Dental"): the website-domain rule catches real chain locations and the
  name would also hit independents. Review the chain table in the Stage 1 report after any change.
- **Explorer rules:** every filter/sort is whitelisted server-side and values are bound parameters; the UI inserts
  data only as text. "Why this lead" shows ONLY rows from the `reasons` table (evidence + source URL); Stage 1
  facts are shown separately and restate stored fields. Export ONLY through `compliance/export.py`
  (gate re-run + suppression re-read at write time, every export audited in `exports`/`export_items`).
  Re-run `leads ui bench` after changing queries or indexes; target p95 < 300 ms at 3M rows.
- **Crawler rules (spec section 7):** robots.txt first (401/403 = disallow all, 5xx = retry later), Crawl-delay
  honored, one request at a time per site and >= per_site_delay_s apart, <= max_pages_per_site, same site only.
  403/429/202/other WAF-style answers and challenge pages = `blocked`: stop, never retry, never evade (no UA
  rotation, no proxies, no JS challenge solving, no decoding of obfuscated emails). Limits live in
  `config/crawl.yaml`; the loader refuses delays under 1 s.
- **Signal rules change only with evidence:** grade a fresh random sample of hits by hand, fix the rule, add every
  false positive you found as a regression test in `tests/test_crawl_extract.py`, bump `EXTRACTOR_VERSION`,
  re-run `leads crawl extract`. A signal under ~90% precision is not used for scoring.
- **Google Places content is never stored** (policy): only `businesses.google_place_id`. Reviews/ratings are
  fetched live in the explorer, shown with attribution, and must not feed scoring or signals without counsel.
  The key is injected by the network proxy for places.googleapis.com (X-Goog-Api-Key), not stored in the app.
- **Experiments:** assignments are frozen (DB trigger) and the call list never shows arm, tier, score, reasons,
  openers or any column that differs by arm. The explorer shows call history, never the arm. Change one
  variable per experiment; the verdict rule (min n, alpha) is set before calling, in `config/experiment.yaml`.
  The database is ephemeral here: commit `experiments/<name>/` after every create and outcomes import.
- **Overture release** is pinned in `global.yaml`. Bumping it requires `leads universe census` and re-confirming codes.
- **Tests that need fixtures** (saved HTML etc.) go in `tests/fixtures/`. Never hit the network in tests.

## Never

- Scrape Google Search or Google Maps pages (use official APIs within terms, or open bulk datasets).
- Guess emails by pattern, or collect personal (non-business) emails.
- Run an LLM or a paid per-record API over the whole universe.
- Export a record that failed the compliance gate, or delete or modify a `suppression` row.
- Put a reason or opener in front of a user that doesn't trace to stored evidence.
