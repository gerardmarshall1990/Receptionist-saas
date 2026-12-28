#!/usr/bin/env bash
# Stage 7 scale-out: crawl continuously (best first) while signals, scores, the gate and the
# export are refreshed every few minutes. Resumable: stop and restart at any time.
#
#   LEADS_DATABASE_URL=... scripts/pipeline.sh [minutes_between_refreshes] [min_free_gb]
#
# Crawl workers stop when the queue is empty or free disk drops below min_free_gb; a final
# refresh then runs. Pages are written to disk before a site is marked done, so extraction
# can safely run while the crawl continues.
set -euo pipefail
cd "$(dirname "$0")/.."

MINUTES="${1:-20}"
MIN_FREE_GB="${2:-6}"
WORKERS="${CRAWL_WORKERS:-2}"
# PIPELINE_MODE=serial (8 GB PCs): crawl workers pause while a refresh (extract/score/gate/export)
# runs, so the two never compete for memory. Default: both run at the same time.
MODE="${PIPELINE_MODE:-parallel}"
CRAWL_MINUTES="${CRAWL_MINUTES:-30}"
# Optional hard stop for the crawl (epoch seconds): the rest of the queue is the low-value tail.
CRAWL_UNTIL="${CRAWL_UNTIL:-9999999999}"

# In the Docker image `leads` is on PATH; locally it runs through uv.
LEADS="${LEADS_CMD:-uv run leads}"
DATA_DIR="${LEADS_DATA_DIR:-data}"
mkdir -p "$DATA_DIR"
free_gb() { df -BG --output=avail "$DATA_DIR" | tail -1 | tr -dc '0-9'; }
# Only never-tried sites keep the crawl going (owner, 2026-12-21): a site that failed is retried
# only alongside new sites (claim() takes due retries when no pending site is left in a batch),
# never one at a time on its own, and a site that failed 3 times is done.
pending() {
  psql "$LEADS_DATABASE_URL" -Atc "select count(*) from crawl_sites where status = 'pending'"
}

crawl_worker() {
  local w=$1
  while (( $(free_gb) >= MIN_FREE_GB )) && (( $(pending) > 0 )) && (( $(date +%s) < CRAWL_UNTIL - 60 )); do
    while [[ $MODE == serial && -e "$DATA_DIR/.refreshing" ]]; do sleep 20; done
    left=$(( (CRAWL_UNTIL - $(date +%s)) / 60 ))
    touch "$DATA_DIR/.crawling-$w"
    $LEADS crawl run --max-sites 100000 --minutes $(( left < CRAWL_MINUTES ? left : CRAWL_MINUTES )) || sleep 30
    rm -f "$DATA_DIR/.crawling-$w"
  done
  echo "crawl worker stopping: $(pending) sites left, $(free_gb) GB free"
}

# Progress for docs/status.md: data/.refresh-step = "step|step started|refresh started|mode" while a
# refresh runs; data/.refresh-last = "started|finished|mode|step=seconds ..." after each one.
step() {
  local now; now=$(date +%s)
  [[ -n ${STEP:-} ]] && TIMES+="$STEP=$((now - STEP_AT)) "
  STEP=$1 STEP_AT=$now
  [[ -n $STEP ]] && echo "$STEP|$now|$REFRESH_AT|$REFRESH_MODE" > "$DATA_DIR/.refresh-step"
  return 0
}

# refresh incremental|full [extract args]. Incremental (every MINUTES): score and gate/export only
# businesses changed since their last run (export also stores their browsing status). Full (once,
# when the crawl of a wave is done): score, gate and export everything and rebuild the export cache.
refresh() {
  REFRESH_MODE=$1 REFRESH_AT=$(date +%s) TIMES="" STEP=""
  if [[ $MODE == serial ]]; then
    touch "$DATA_DIR/.refreshing"   # workers finish their current round, then wait
    while compgen -G "$DATA_DIR/.crawling-*" >/dev/null; do sleep 20; done
  fi
  echo "refresh ($REFRESH_MODE) at $(date -u +%H:%M): $(pending) sites left, $(free_gb) GB free"
  # While crawling: only newly crawled sites. The final refresh (after the crawl) also re-extracts
  # sites done with an older extractor version, so a rule fix costs one full pass, not one per refresh.
  step extract;     $LEADS crawl extract ${2:---new-only}
  # $0 cloud mode: delete saved pages once extracted (evidence stays in Postgres), so disk never caps the crawl.
  step prune-pages; [[ ${PRUNE_PAGES:-0} == 1 ]] && $LEADS crawl prune-pages
  if [[ $REFRESH_MODE == full ]]; then
    step score;      $LEADS score run
    step compliance; $LEADS compliance check
    step export;     $LEADS export run --rebuild-cache | grep -E '^(export|files:|  (pass|blocked|candidates|band2|band3) )' || true
  else
    step score;      $LEADS score run --incremental
    step export;     $LEADS export run --incremental --store-status | grep -E '^(export|files:|  (pass|blocked|candidates|band2|band3|changed|audit_rows) )' || true
  fi
  step prune;       $LEADS export prune --keep 1   # latest export's files only (audit kept as needed)
  step ""
  echo "$REFRESH_AT|$(date +%s)|$REFRESH_MODE|$TIMES" > "$DATA_DIR/.refresh-last"
  rm -f "$DATA_DIR/.refresh-step" "$DATA_DIR/.refreshing"
  echo "refresh ($REFRESH_MODE) done in $(( $(date +%s) - REFRESH_AT ))s: $TIMES"
}

pg_isready -q || { echo "postgres is down; start it and re-run"; exit 1; }
pids=()
rm -f "$DATA_DIR"/.refreshing "$DATA_DIR"/.crawling-*
for ((w = 1; w <= WORKERS; w++)); do crawl_worker "$w" & pids+=($!); done
trap 'kill "${pids[@]}" 2>/dev/null || true' EXIT

running() { for p in "${pids[@]}"; do kill -0 "$p" 2>/dev/null && return 0; done; return 1; }
rm -f "$DATA_DIR/.refresh-step"
# Catch up straight away, then every MINUTES. Nothing left to crawl (a restart after the wave's
# crawl ended): go straight to the full pass, which does the same work and more.
if (( $(pending) > 0 )); then refresh incremental; else wait "${pids[@]}" || true; fi
while running; do
  sleep $((MINUTES * 60))
  refresh incremental
done
# Crawl error retry pass (owner, 2026-12-28): once, at the end of the US wave 3 crawl, before its
# full pass, so the recovered sites go through it. Keyed on run_max.sh's markers: a running
# run_max.sh can't pick up a new phase until it restarts, but pipeline.sh is started per wave.
retry_due() { [[ -e "$DATA_DIR/.max-us-w3-load" && ! -e "$DATA_DIR/.max-us-w3-crawl" ]]; }
if retry_due && [[ ! -e "$DATA_DIR/error-retry/done" ]]; then
  scripts/retry_errors.sh || echo "error retry pass failed; the full pass runs anyway"
fi
refresh full " "                         # end of the wave: full pass (version-aware extract)
if retry_due && [[ -e "$DATA_DIR/error-retry/done" && ! -e "$DATA_DIR/error-retry/reported" ]]; then
  scripts/retry_errors.sh report || echo "error retry report failed"
fi
echo "done: $(psql "$LEADS_DATABASE_URL" -Atc "select count(*) from businesses where compliance_status = 'pass'") leads pass the gate"
