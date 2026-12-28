# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-28 22:00 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `max-us-w2-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl, phase-6-au-load, phase-7-au-crawl, max-us-w1-load, max-us-w1-crawl, max-us-w2-load
- **Sites left to crawl (pending):** 335,396
- **Crawl queue:** blocked 160,403, done 1,205,309, error 538,261, offsite 107,986, parked 3,100, pending 335,396, robots_disallowed 152,070, running 272
- **Businesses loaded:** US 3,951,377, AU 77,490, CA 19,902
- **Disk free:** 80 GB
- **Refresh running:** yes (incremental), step `export` since 2026-12-28 21:25 UTC (36 min); refresh started 2026-12-28 21:08 UTC (53 min ago)
- **Last refresh:** full, took 9 h 26 min, finished 2026-12-28 20:21 UTC (extract 7 h 32 min, prune-pages 3 min, score 23 min, compliance 38 min, export 48 min, prune 0 min)
- **Last export:** 2026-12-28 19:54 UTC (full)
- **Last boot check:** PASS (boot 2026-12-28 10:55:18 UTC)
- **Last error:** none

## Totals by country and band (export `20261228-195441-a131b57d`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| AU | 6,831 | 31,335 | 31,644 |
| CA | 1,240 | 7,841 | 5,934 |
| US | 148,950 | 1,026,978 | 1,548,525 |
| **All** | **157,021** | **1,066,154** | **1,586,103** |
