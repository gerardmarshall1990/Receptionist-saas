#!/usr/bin/env bash
# Max-database build (owner, 2026-12-21): every phone-bookable niche, filter at dial time.
# Order: US wave 1 -> 2 -> 3, then Canada, then Australia (UK held for CTPS). Each load is followed
# by a best-first crawl (scripts/pipeline.sh). Resumable: finished phases leave data/.max-<phase>.
#
# Disk rule (owner): if free disk gets within 5 GB of full, stop and tell the owner before deleting
# anything. The crawl stops at 6 GB free; this driver refuses to start a load below MIN_LOAD_GB and
# stops for good (exit 3) whenever free disk is under 6 GB.
set -euo pipefail
cd "$(dirname "$0")/.."
export LEADS_DATABASE_URL="${LEADS_DATABASE_URL:-postgresql://leads:leads@localhost:5432/frontdesk_leads}"
DATA_DIR="${LEADS_DATA_DIR:-data}"
LEADS="${LEADS_CMD:-uv run leads}"
export PRUNE_PAGES=1 CRAWL_WORKERS="${CRAWL_WORKERS:-3}"
MIN_LOAD_GB="${MIN_LOAD_GB:-15}"

WAVE1=(health_medical home_services accounting_tax auto_services insurance_other legal_services
       real_estate_services auto_dealer real_estate_agent)
WAVE2=(home_care childcare funeral_homes mortgage moving_storage cleaning education_tutoring
       pet_services engineering health_low_value)
WAVE3=(events_venues beauty_wellness fitness restaurants_catering financial_general
       professional_general auto_walk_in cleaning_walk_in)
CORE_T1=(plumbing hvac electrical roofing_restoration dental law_small auto_repair locksmith towing
         garage_door pest_control septic chiropractic veterinary physiotherapy property_management
         med_spa landscaping)

done_() { [[ -e "$DATA_DIR/.max-$1" ]]; }
mark() { date -u +%FT%TZ > "$DATA_DIR/.max-$1"; echo "== max phase $1 done $(date -u +%H:%M)"; }
free_gb() { df -BG --output=avail "$DATA_DIR" | tail -1 | tr -dc '0-9'; }
disk_stop() {
  echo "== DISK STOP $(date -u +%FT%TZ): $(free_gb) GB free ($1). Nothing deleted; waiting for the owner."
  date -u +%FT%TZ > "$DATA_DIR/.max-DISK-STOP"
  exit 3
}
need_disk() { (( $(free_gb) >= MIN_LOAD_GB )) || disk_stop "below ${MIN_LOAD_GB} GB before loading $1"; }

load() {  # load <country> <batch> <categories...>
  local cc=$1 batch=$2; shift 2
  for cat in "$@"; do
    need_disk "$cc $cat"
    $LEADS universe extract --country "$cc" --categories "$cat"
    $LEADS universe build --country "$cc" --categories "$cat"
    $LEADS universe load --country "$cc" --categories "$cat" --add --batch "$batch" --per-niche 100000000
  done
  $LEADS crawl enqueue --all
}
crawl() {
  scripts/pipeline.sh 20 6
  (( $(free_gb) >= 6 )) || disk_stop "crawl stopped on low disk"
}

mkdir -p "$DATA_DIR"
[[ -e "$DATA_DIR/.max-DISK-STOP" ]] && { echo "disk stop in place (data/.max-DISK-STOP): owner decides"; exit 3; }

done_ us-w1-load  || { echo "== US wave 1 load"; load US max-us-w1 "${WAVE1[@]}"; mark us-w1-load; }
done_ us-w1-crawl || { echo "== US wave 1 crawl"; crawl; mark us-w1-crawl; }
done_ us-w2-load  || { echo "== US wave 2 load"; load US max-us-w2 "${WAVE2[@]}"; mark us-w2-load; }
done_ us-w2-crawl || { echo "== US wave 2 crawl"; crawl; mark us-w2-crawl; }
done_ us-w3-load  || { echo "== US wave 3 load"; load US max-us-w3 "${WAVE3[@]}"; mark us-w3-load; }
done_ us-w3-crawl || { echo "== US wave 3 crawl"; crawl; mark us-w3-crawl; }
done_ ca-load     || { echo "== Canada load"; load CA max-ca "${WAVE1[@]}" "${WAVE2[@]}" "${WAVE3[@]}"; mark ca-load; }
done_ ca-crawl    || { echo "== Canada crawl"; crawl; mark ca-crawl; }
if ! done_ au-load; then
  echo "== Australia load (core, Tier 1/2 and the max set)"
  $LEADS universe census --country AU || true  # codes missing in AU are reported, not fatal
  load AU au "${CORE_T1[@]}" "${WAVE1[@]}" "${WAVE2[@]}" "${WAVE3[@]}"
  mark au-load
fi
done_ au-crawl    || { echo "== Australia crawl"; crawl; mark au-crawl; }
echo "== max build done $(date -u +%FT%TZ) (UK held for CTPS)"
