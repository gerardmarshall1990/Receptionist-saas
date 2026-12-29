# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-29 13:01 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `max-us-w2-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl, phase-6-au-load, phase-7-au-crawl, max-us-w1-load, max-us-w1-crawl, max-us-w2-load
- **Sites left to crawl (pending):** 3,640
- **Crawl queue:** blocked 184,163, done 1,395,635, error 622,448, offsite 125,425, parked 3,588, pending 3,640, robots_disallowed 167,575, running 323
- **Businesses loaded:** US 3,951,377, AU 77,490, CA 19,902
- **Disk free:** 80 GB
- **Refresh running:** yes (incremental), step `export` since 2026-12-29 12:04 UTC (59 min); refresh started 2026-12-29 09:34 UTC (3 h 29 min ago)
- **Last refresh:** incremental, took 3 h 46 min, finished 2026-12-29 09:14 UTC (extract 2 h 21 min, prune-pages 1 min, score 7 min, export 1 h 15 min, prune 0 min)
- **Last export:** 2026-12-29 12:31 UTC (incremental)
- **Last boot check:** PASS (boot 2026-12-28 10:55:18 UTC)
- **Last error:** none

## Totals by country and band (export `20261229-123041-7e321a4e`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| AU | 6,831 | 31,335 | 31,644 |
| CA | 1,240 | 7,841 | 5,934 |
| US | 157,380 | 1,198,655 | 1,857,731 |
| **All** | **165,451** | **1,237,831** | **1,895,309** |
