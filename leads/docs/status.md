# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-23 16:00 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `max-us-w1-load`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl, phase-6-au-load, phase-7-au-crawl
- **Sites left to crawl (pending):** 0
- **Crawl queue:** blocked 37,751, done 488,965, error 167,436, offsite 37,872, parked 1,130, robots_disallowed 45,711
- **Businesses loaded:** US 3,125,284, AU 77,490, CA 19,902
- **Disk free:** 118 GB
- **Last error:** 2026-12-21T13:33:48.553280Z `command_failed`: 8 of 2000 leads are not in this database (load the same Overture release and categories first); e.g. [('overture', '043fba07-afb2-45ec-a69a-b<number>'), ('overture', '4b31d58e-92c3-488e-a172-b2e85a

## Totals by country and band (export `20261223-054457-e8f0fd39`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| AU | 6,830 | 31,310 | 31,670 |
| CA | 1,240 | 7,841 | 5,934 |
| US | 86,958 | 380,076 | 513,335 |
| **All** | **95,028** | **419,227** | **550,939** |
