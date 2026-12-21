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

refresh() {
  if [[ $MODE == serial ]]; then
    touch "$DATA_DIR/.refreshing"   # workers finish their current round, then wait
    while compgen -G "$DATA_DIR/.crawling-*" >/dev/null; do sleep 20; done
  fi
  echo "refresh at $(date -u +%H:%M): $(pending) sites left, $(free_gb) GB free"
  # While crawling: only newly crawled sites. The final refresh (after the crawl) also re-extracts
  # sites done with an older extractor version, so a rule fix costs one full pass, not one per refresh.
  $LEADS crawl extract ${1:---new-only}
  # $0 cloud mode: delete saved pages once extracted (evidence stays in Postgres), so disk never caps the crawl.
  [[ ${PRUNE_PAGES:-0} == 1 ]] && $LEADS crawl prune-pages
  $LEADS score run
  $LEADS compliance check
  $LEADS export run | grep -E '^(export|files:|  (pass|blocked|candidates) )' || true
  $LEADS export prune --keep 1           # latest export only (owner, 2026-12-21: slim the DB)   
  rm -f "$DATA_DIR/.refreshing"
}

pg_isready -q || { echo "postgres is down; start it and re-run"; exit 1; }
pids=()
rm -f "$DATA_DIR"/.refreshing "$DATA_DIR"/.crawling-*
for ((w = 1; w <= WORKERS; w++)); do crawl_worker "$w" & pids+=($!); done
trap 'kill "${pids[@]}" 2>/dev/null || true' EXIT

running() { for p in "${pids[@]}"; do kill -0 "$p" 2>/dev/null && return 0; done; return 1; }
refresh                                  # catch up straight away, then every MINUTES
while running; do
  sleep $((MINUTES * 60))
  refresh
done
refresh " "                              # final: version-aware incremental pass
echo "done: $(psql "$LEADS_DATABASE_URL" -Atc "select count(*) from businesses where compliance_status = 'pass'") leads pass the gate"
