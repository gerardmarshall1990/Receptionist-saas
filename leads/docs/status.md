# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-29 12:00 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `max-us-w2-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl, phase-6-au-load, phase-7-au-crawl, max-us-w1-load, max-us-w1-crawl, max-us-w2-load
- **Sites left to crawl (pending):** 33,683
- **Crawl queue:** blocked 181,902, done 1,378,411, error 615,286, offsite 123,625, parked 3,549, pending 33,683, robots_disallowed 166,008, running 333
- **Businesses loaded:** US 3,951,377, AU 77,490, CA 19,902
- **Disk free:** 85 GB
- **Refresh running:** yes (incremental), step `score` since 2026-12-29 11:57 UTC (2 min); refresh started 2026-12-29 09:34 UTC (2 h 26 min ago)
- **Last refresh:** incremental, took 3 h 46 min, finished 2026-12-29 09:14 UTC (extract 2 h 21 min, prune-pages 1 min, score 7 min, export 1 h 15 min, prune 0 min)
- **Last export:** 2026-12-29 08:27 UTC (incremental)
- **Last boot check:** PASS (boot 2026-12-28 10:55:18 UTC)
- **Last error:** none

## Totals by country and band (export `20261229-082647-bc510c1d`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| AU | 6,831 | 31,335 | 31,644 |
| CA | 1,240 | 7,841 | 5,934 |
| US | 155,216 | 1,148,516 | 1,911,238 |
| **All** | **163,287** | **1,187,692** | **1,948,816** |
