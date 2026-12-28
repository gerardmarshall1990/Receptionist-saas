#!/usr/bin/env bash
# Crawl error retry pass (owner, 2026-12-28). Run by pipeline.sh once, at the end of the US wave 3
# crawl, before that wave's full pass (so the recovered sites are extracted, scored and exported).
#   scripts/retry_errors.sh          pass 1, then pass 2 (an hour later) on what failed again
#   scripts/retry_errors.sh report   after the full pass: docs/reports/error-retry.md, pushed
# Only transient errors are retried, slower than the main crawl, at most 2 extra tries per site
# (src/leads_engine/crawl/retry.py). Resumable: data/error-retry/pass<N>.json / pass<N>.done.
set -euo pipefail
cd "$(dirname "$0")/.."
LEADS="${LEADS_CMD:-uv run leads}"
DATA_DIR="${LEADS_DATA_DIR:-data}"
S="$DATA_DIR/error-retry"
WORKERS="${RETRY_WORKERS:-3}"          # x 16 sites = 48 at once (main crawl: 3 x 32)
CONC="${RETRY_CONCURRENCY:-16}"
DELAY="${RETRY_DELAY_S:-4}"            # main crawl: 2 s
TIMEOUT="${RETRY_TIMEOUT_S:-40}"       # main crawl: 15 s
MIN_FREE_GB="${MIN_FREE_GB:-6}"
mkdir -p "$S"
pending() { psql "$LEADS_DATABASE_URL" -Atc "select count(*) from crawl_sites where status = 'pending'"; }
free_gb() { df -BG --output=avail "$DATA_DIR" | tail -1 | tr -dc '0-9'; }

if [[ ${1:-} == report ]]; then
  $LEADS crawl retry-report --out docs/reports/error-retry.md
  if [[ ${RETRY_PUSH:-1} == 1 ]]; then   # counts only, like status.md
    git add docs/reports/error-retry.md
    git diff --cached --quiet -- docs/reports/error-retry.md || {
      git commit -q --only docs/reports/error-retry.md -m "Crawl error retry pass: report

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
      git push -q origin HEAD:claude/cool-ptolemy-d0rlkh || echo "report push failed; the next hourly status push sends it"
    }
  fi
  date -u +%FT%T+00:00 > "$S/reported"
  exit 0
fi

worker() {
  while (( $(pending) > 0 )) && (( $(free_gb) >= MIN_FREE_GB )); do
    $LEADS crawl run --pending-only --max-sites 100000 --minutes 60 \
      --concurrency "$CONC" --per-site-delay "$DELAY" --timeout "$TIMEOUT" || sleep 30
  done
}

$LEADS db migrate
for pass in 1 2; do
  [[ -e "$S/pass$pass.done" ]] && continue
  if [[ ! -e "$S/pass$pass.json" ]]; then
    (( pass == 1 )) || sleep "${RETRY_GAP_S:-3600}"   # give pass-1 failures time to come back
    $LEADS crawl retry-queue --pass "$pass"
  fi
  echo "error retry pass $pass at $(date -u +%H:%M): $(pending) sites queued"
  pids=()
  for ((w = 1; w <= WORKERS; w++)); do worker & pids+=($!); done
  wait "${pids[@]}"
  (( $(free_gb) >= MIN_FREE_GB )) || { echo "error retry: low disk, stopping"; exit 0; }
  date -u +%FT%T+00:00 > "$S/pass$pass.done"
  echo "error retry pass $pass done at $(date -u +%H:%M)"
done
[[ -e "$S/done" ]] || date -u +%FT%T+00:00 > "$S/done"
