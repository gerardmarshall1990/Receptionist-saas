#!/usr/bin/env bash
# One-off (2026-12-24): switch the running pipeline to incremental refreshes without losing the
# in-flight full gate. Waits for `compliance check` to finish, stops the old pipeline's uncached
# full export (the old pipeline ignores export failures, so the crawl goes on), builds the
# updated_at index without blocking writers, applies migrations, restarts the pipeline, and
# pushes docs/status.md once the first new refresh is done. Log: data/deploy-incremental.log
set -uo pipefail
cd "$(dirname "$0")/../.."
set -a; . deploy/.env; set +a
LOG=data/deploy-incremental.log
OLD_PIPELINE=${1:?old pipeline.sh pid}
log() { echo "$(date -u +%FT%TZ) $*" >> "$LOG"; }
log "waiting for the in-flight compliance check"
while pgrep -f "leads compliance check" >/dev/null; do sleep 15; done
log "compliance check finished"
if kill -0 "$OLD_PIPELINE" 2>/dev/null; then
  for _ in $(seq 1 180); do
    if pkill -f "leads export run"; then log "stopped the old full export"; break; fi
    sleep 1
  done
  while pgrep -f "leads (export|score|crawl extract|crawl prune)" >/dev/null; do sleep 5; done
  log "old refresh done; crawl still running"
fi
for attempt in 1 2 3; do
  psql -qc "create index concurrently if not exists businesses_updated_at_idx on businesses (updated_at)" >> "$LOG" 2>&1
  valid=$(psql -Atc "select indisvalid from pg_index where indexrelid = 'businesses_updated_at_idx'::regclass" 2>/dev/null)
  [[ $valid == t ]] && break
  log "index attempt $attempt not valid; dropping and retrying"
  psql -qc "drop index concurrently if exists businesses_updated_at_idx" >> "$LOG" 2>&1
done
log "index valid: ${valid:-?}"
uv run leads db migrate >> "$LOG" 2>&1 && log "migrations applied"
restart_at=$(date +%s)
sudo systemctl restart alphacall-pipeline && log "pipeline restarted on the new code"
while true; do
  sleep 60
  if [[ -f data/.refresh-last ]] && (( $(cut -d'|' -f2 data/.refresh-last) > restart_at )); then break; fi
done
log "first incremental refresh done: $(cat data/.refresh-last)"
deploy/gcp/status.sh >> "$LOG" 2>&1 && log "status.md pushed"
