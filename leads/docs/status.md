# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-22 18:02 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `phase-5-tier2-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load
- **Sites left to crawl (pending):** 85,485
- **Crawl queue:** blocked 31,986, done 395,694, error 137,664, offsite 31,067, parked 849, pending 85,485, robots_disallowed 39,633, running 339
- **Businesses loaded:** US 1,077,339, CA 19,902
- **Disk free:** 121 GB
- **Last error:** 2026-12-21T13:33:48.553280Z `command_failed`: 8 of 2000 leads are not in this database (load the same Overture release and categories first); e.g. [('overture', '043fba07-afb2-45ec-a69a-b<number>'), ('overture', '4b31d58e-92c3-488e-a172-b2e85a

## Totals by country and band (export `20261222-164937-bfe647ee`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| CA | 0 | 0 | 15,087 |
| US | 76,517 | 311,112 | 594,558 |
| **All** | **76,517** | **311,112** | **609,645** |
