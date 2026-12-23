# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-23 00:01 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `phase-6-au-load`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl
- **Sites left to crawl (pending):** 0
- **Crawl queue:** blocked 35,992, done 450,986, error 155,749, offsite 35,432, parked 973, robots_disallowed 43,585
- **Businesses loaded:** US 1,077,339, CA 19,902, AU 4,204
- **Disk free:** 122 GB
- **Last error:** 2026-12-21T13:33:48.553280Z `command_failed`: 8 of 2000 leads are not in this database (load the same Overture release and categories first); e.g. [('overture', '043fba07-afb2-45ec-a69a-b<number>'), ('overture', '4b31d58e-92c3-488e-a172-b2e85a

## Totals by country and band (export `20261222-234514-0ccfff7d`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| CA | 1,240 | 7,841 | 5,934 |
| US | 86,958 | 380,076 | 513,335 |
| **All** | **88,198** | **387,917** | **519,269** |
