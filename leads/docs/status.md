# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-30 14:00 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `max-us-w3-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl, phase-6-au-load, phase-7-au-crawl, max-us-w1-load, max-us-w1-crawl, max-us-w2-load, max-us-w2-crawl, max-us-w3-load
- **Sites left to crawl (pending):** 717,980
- **Crawl queue:** blocked 224,793, done 1,613,936, error 757,986, offsite 148,279, parked 4,550, pending 717,980, robots_disallowed 186,617, running 295
- **Businesses loaded:** US 5,940,941, AU 77,490, CA 19,902
- **Disk free:** 64 GB
- **Refresh running:** yes (incremental), step `export` since 2026-12-30 13:19 UTC (44 min); refresh started 2026-12-30 09:39 UTC (4 h 24 min ago)
- **Last refresh:** incremental, took 7 h 17 min, finished 2026-12-30 09:19 UTC (extract 3 h 23 min, prune-pages 1 min, score 22 min, export 3 h 24 min, prune 5 min)
- **Last export:** 2026-12-30 06:53 UTC (incremental)
- **Last boot check:** PASS (boot 2026-12-30 02:00:29 UTC)
- **Last error:** none

## Totals by country and band (export `20261230-065212-f213470a`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| AU | 6,831 | 31,345 | 31,634 |
| CA | 1,240 | 7,841 | 5,934 |
| US | 160,055 | 1,323,278 | 3,407,879 |
| **All** | **168,126** | **1,362,464** | **3,445,447** |
