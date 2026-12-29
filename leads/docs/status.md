# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-29 03:00 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `max-us-w2-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl, phase-6-au-load, phase-7-au-crawl, max-us-w1-load, max-us-w1-crawl, max-us-w2-load
- **Sites left to crawl (pending):** 217,695
- **Crawl queue:** blocked 171,827, done 1,269,500, error 566,689, offsite 116,205, parked 3,255, pending 217,695, robots_disallowed 157,325, running 301
- **Businesses loaded:** US 3,951,377, AU 77,490, CA 19,902
- **Disk free:** 85 GB
- **Refresh running:** yes (incremental), step `extract` since 2026-12-29 01:55 UTC (1 h 06 min); refresh started 2026-12-29 01:55 UTC (1 h 06 min ago)
- **Last refresh:** incremental, took 2 h 37 min, finished 2026-12-29 01:35 UTC (extract 1 h 42 min, prune-pages 0 min, score 9 min, export 44 min, prune 0 min)
- **Last export:** 2026-12-29 01:06 UTC (incremental)
- **Last boot check:** PASS (boot 2026-12-28 10:55:18 UTC)
- **Last error:** none

## Totals by country and band (export `20261229-010529-9dcc4606`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| AU | 6,831 | 31,335 | 31,644 |
| CA | 1,240 | 7,841 | 5,934 |
| US | 150,604 | 1,057,475 | 2,009,564 |
| **All** | **158,675** | **1,096,651** | **2,047,142** |
