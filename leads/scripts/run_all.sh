#!/usr/bin/env bash
# Everything, best first, in this workspace at $0 (owner, 2026-12-20). Idempotent and resumable:
# each finished phase leaves a marker in $DATA_DIR, so a restart continues where it stopped.
#   scripts/resume.sh     (starts Postgres, then runs this in the background)
#
# Phases:
#   1. US rebuild: core + Tier 1 niches from Overture, pilot1 experiment restored, every website queued
#   2. crawl until the queue is empty (pipeline.sh: extract, prune pages, score, gate, export every 20 min)
#   3. Canada fixes: re-extract Canada with the current rules (pages still on disk)
#   4. Tier 2 (US + Canada): physio, property management, med spa, landscaping in full;
#      insurance agencies as a small pilot (captive-agent losses measured first)
#   5. crawl Tier 2 until the queue is empty
set -euo pipefail
cd "$(dirname "$0")/.."
export LEADS_DATABASE_URL="${LEADS_DATABASE_URL:-postgresql://leads:leads@localhost:5432/frontdesk_leads}"
DATA_DIR="${LEADS_DATA_DIR:-data}"
LEADS="${LEADS_CMD:-uv run leads}"
export PRUNE_PAGES=1 CRAWL_WORKERS="${CRAWL_WORKERS:-3}"
CORE_T1=plumbing,hvac,electrical,roofing_restoration,dental,law_small,auto_repair,locksmith,towing,garage_door,pest_control,septic,chiropractic,veterinary
TIER2_FULL=(physiotherapy property_management med_spa landscaping)

done_() { [[ -e "$DATA_DIR/.phase-$1" ]]; }
mark() { date -u +%FT%TZ > "$DATA_DIR/.phase-$1"; echo "== phase $1 done $(date -u +%H:%M)"; }
mkdir -p "$DATA_DIR"

if ! done_ 1-us-load; then
  echo "== phase 1: US rebuild (core + Tier 1)"
  $LEADS db migrate
  $LEADS universe extract --country US --categories "$CORE_T1"
  $LEADS universe build --country US --categories "$CORE_T1"
  $LEADS universe load --country US --categories "$CORE_T1" --all
  $LEADS experiment restore pilot1 || echo "warning: pilot1 restore failed (see above); continuing"
  $LEADS crawl enqueue --all
  mark 1-us-load
fi

if ! done_ 2-us-crawl; then
  echo "== phase 2: crawl (best first) until the queue is empty"
  scripts/pipeline.sh 20 6
  mark 2-us-crawl
fi

if ! done_ 3-ca-fix; then
  echo "== phase 3: Canada fixes (current rules)"
  $LEADS crawl extract --batch ca
  $LEADS crawl prune-pages
  mark 3-ca-fix
fi

if ! done_ 4-tier2-load; then
  echo "== phase 4: Tier 2 (US + Canada)"
  for cc in US CA; do
    for cat in "${TIER2_FULL[@]}"; do
      $LEADS universe extract --country "$cc" --categories "$cat"
      $LEADS universe build --country "$cc" --categories "$cat"
      $LEADS universe load --country "$cc" --categories "$cat" --add --batch "tier2-$(tr 'A-Z' 'a-z' <<<"$cc")" --per-niche 10000000
    done
    # Insurance: pilot sample first, to measure captive-agent losses before any full build.
    $LEADS universe extract --country "$cc" --categories insurance_agency
    $LEADS universe build --country "$cc" --categories insurance_agency
    $LEADS universe load --country "$cc" --categories insurance_agency --add --batch "insurance-pilot" --per-niche 2000
  done
  $LEADS crawl enqueue --all
  mark 4-tier2-load
fi

if ! done_ 5-tier2-crawl; then
  echo "== phase 5: crawl Tier 2 until the queue is empty"
  scripts/pipeline.sh 20 6
  mark 5-tier2-crawl
fi
# Australia (owner, 2026-12-21): same rules as US/CA. Core + Tier 1 + Tier 2 niches, no insurance.
if ! done_ 6-au-load; then
  echo "== phase 6: Australia"
  $LEADS universe census --country AU || true  # codes missing in AU are reported, not fatal
  for cat in ${CORE_T1//,/ } "${TIER2_FULL[@]}"; do
    $LEADS universe extract --country AU --categories "$cat"
    $LEADS universe build --country AU --categories "$cat"
    $LEADS universe load --country AU --categories "$cat" --add --batch au --per-niche 10000000
  done
  $LEADS crawl enqueue --all
  mark 6-au-load
fi

if ! done_ 7-au-crawl; then
  echo "== phase 7: crawl Australia until the queue is empty"
  scripts/pipeline.sh 20 6
  mark 7-au-crawl
fi
echo "== all phases done $(date -u +%FT%TZ)"

# Max-database build (owner, 2026-12-21) continues in its own driver.
exec scripts/run_max.sh
