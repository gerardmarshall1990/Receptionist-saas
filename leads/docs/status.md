# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-29 07:01 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `max-us-w2-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl, phase-6-au-load, phase-7-au-crawl, max-us-w1-load, max-us-w1-crawl, max-us-w2-load
- **Sites left to crawl (pending):** 135,020
- **Crawl queue:** blocked 176,151, done 1,319,859, error 587,508, offsite 119,571, parked 3,384, pending 135,020, robots_disallowed 160,974, running 330
- **Businesses loaded:** US 3,951,377, AU 77,490, CA 19,902
- **Disk free:** 84 GB
- **Refresh running:** yes (incremental), step `extract` since 2026-12-29 05:27 UTC (1 h 34 min); refresh started 2026-12-29 05:27 UTC (1 h 34 min ago)
- **Last refresh:** incremental, took 3 h 12 min, finished 2026-12-29 05:07 UTC (extract 2 h 12 min, prune-pages 1 min, score 5 min, export 52 min, prune 0 min)
- **Last export:** 2026-12-29 04:29 UTC (incremental)
- **Last boot check:** PASS (boot 2026-12-28 10:55:18 UTC)
- **Last error:** none

## Totals by country and band (export `20261229-042823-5275d731`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| AU | 6,831 | 31,335 | 31,644 |
| CA | 1,240 | 7,841 | 5,934 |
| US | 151,933 | 1,098,023 | 1,966,643 |
| **All** | **160,004** | **1,137,199** | **2,004,221** |
