# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-23 02:01 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `phase-7-au-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl, phase-6-au-load
- **Sites left to crawl (pending):** 5,897
- **Crawl queue:** blocked 37,612, done 485,133, error 165,796, offsite 37,590, parked 1,112, pending 5,897, robots_disallowed 45,408, running 317
- **Businesses loaded:** US 1,077,339, AU 77,490, CA 19,902
- **Disk free:** 121 GB
- **Last error:** 2026-12-21T13:33:48.553280Z `command_failed`: 8 of 2000 leads are not in this database (load the same Overture release and categories first); e.g. [('overture', '043fba07-afb2-45ec-a69a-b<number>'), ('overture', '4b31d58e-92c3-488e-a172-b2e85a

## Totals by country and band (export `20261223-011659-cc46b796`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| AU | 0 | 0 | 70,779 |
| CA | 1,240 | 7,841 | 5,934 |
| US | 86,958 | 380,076 | 513,335 |
| **All** | **88,198** | **387,917** | **590,048** |
