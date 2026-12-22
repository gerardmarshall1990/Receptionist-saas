# Leads engine status (GCP VM `alphacall-leads`)

Updated 2026-12-22 19:00 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `phase-5-tier2-crawl`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load
- **Sites left to crawl (pending):** 59,362
- **Crawl queue:** blocked 33,330, done 411,885, error 143,222, offsite 32,784, parked 879, pending 59,362, robots_disallowed 40,960, running 295
- **Businesses loaded:** US 1,077,339, CA 19,902
- **Disk free:** 122 GB
- **Last error:** 2026-12-21T13:33:48.553280Z `command_failed`: 8 of 2000 leads are not in this database (load the same Overture release and categories first); e.g. [('overture', '043fba07-afb2-45ec-a69a-b<number>'), ('overture', '4b31d58e-92c3-488e-a172-b2e85a

## Totals by country and band (export `20261222-185007-7437053c`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| CA | 543 | 1,847 | 12,675 |
| US | 80,970 | 326,664 | 574,137 |
| **All** | **81,513** | **328,511** | **586,812** |
