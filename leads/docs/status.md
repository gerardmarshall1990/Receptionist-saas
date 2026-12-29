# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-29 00:01 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `max-us-w2-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl, phase-6-au-load, phase-7-au-crawl, max-us-w1-load, max-us-w1-crawl, max-us-w2-load
- **Sites left to crawl (pending):** 289,679
- **Crawl queue:** blocked 165,027, done 1,229,920, error 549,395, offsite 111,178, parked 3,161, pending 289,679, robots_disallowed 154,138, running 299
- **Businesses loaded:** US 3,951,377, AU 77,490, CA 19,902
- **Disk free:** 83 GB
- **Refresh running:** yes (incremental), step `extract` since 2026-12-28 22:57 UTC (1 h 04 min); refresh started 2026-12-28 22:57 UTC (1 h 04 min ago)
- **Last refresh:** incremental, took 1 h 28 min, finished 2026-12-28 22:37 UTC (extract 0 min, prune-pages 0 min, score 16 min, export 1 h 11 min, prune 0 min)
- **Last export:** 2026-12-28 21:51 UTC (incremental)
- **Last boot check:** PASS (boot 2026-12-28 10:55:18 UTC)
- **Last error:** none

## Totals by country and band (export `20261228-215109-a3ab8a82`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| AU | 6,831 | 31,335 | 31,644 |
| CA | 1,240 | 7,841 | 5,934 |
| US | 148,950 | 1,026,978 | 2,042,642 |
| **All** | **157,021** | **1,066,154** | **2,080,220** |
