# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-22 17:00 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `phase-5-tier2-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load
- **Sites left to crawl (pending):** 111,210
- **Crawl queue:** blocked 30,668, done 380,041, error 131,960, offsite 29,413, parked 809, pending 111,210, robots_disallowed 38,342, running 274
- **Businesses loaded:** US 1,077,339, CA 19,902
- **Disk free:** 121 GB
- **Last error:** 2026-12-21T13:33:48.553280Z `command_failed`: 8 of 2000 leads are not in this database (load the same Overture release and categories first); e.g. [('overture', '043fba07-afb2-45ec-a69a-b<number>'), ('overture', '4b31d58e-92c3-488e-a172-b2e85a

## Totals by country and band (export `20261222-164937-bfe647ee`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| CA | 0 | 0 | 15,087 |
| US | 76,517 | 311,112 | 594,558 |
| **All** | **76,517** | **311,112** | **609,645** |
