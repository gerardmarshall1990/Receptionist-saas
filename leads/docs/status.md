# Leads engine status (GCP VM `alphacall-leads`)

Updated 2027-01-02 16:00 UTC, hourly by `deploy/gcp/status.sh`. Counts only: no contact data.

- **Phase now:** `max-ca-load`
- **Phases done:** phase-1-us-load, phase-2-us-crawl, phase-3-ca-fix, phase-4-tier2-load, phase-5-tier2-crawl, phase-6-au-load, phase-7-au-crawl, max-us-w1-load, max-us-w1-crawl, max-us-w2-load, max-us-w2-crawl, max-us-w3-load, max-us-w3-crawl
- **Sites left to crawl (pending):** 0
- **Crawl queue:** blocked 281,344, done 2,043,123, error 892,688, offsite 194,351, parked 6,817, robots_disallowed 236,113
- **Businesses loaded:** US 5,940,941, CA 144,883, AU 77,490
- **Disk free:** 51 GB
- **Refresh running:** yes, step `export run` since 2027-01-02 14:56 UTC (1 h 05 min)
- **Last refresh:** full, took 11 h 57 min, finished 2027-01-02 14:45 UTC (extract 7 h 10 min, prune-pages 2 min, score 1 h 13 min, compliance 1 h 31 min, export 1 h 57 min, prune 1 min)
- **Last export:** 2027-01-02 13:28 UTC (full)
- **Export memory:** incremental export running, peak 7.7 GB RAM + 1.2 GB swap so far (2027-01-02 16:01 UTC)
- **Pipeline service:** restarted automatically 11 times since the last boot (last result: success)
- **Last boot check:** PASS (boot 2026-12-30 02:00:29 UTC)
- **Error retry pass:** 77,154 sites recovered, 4,981 new Band 1 leads (final; docs/reports/error-retry.md)
- **Last error:** none

## Totals by country and band (export `20270102-132740-7ec0ab96`)

| Country | Band 1 | Band 2 | Band 3 |
|---|---:|---:|---:|
| AU | 6,982 | 31,840 | 30,940 |
| CA | 1,270 | 8,039 | 5,704 |
| US | 173,506 | 1,900,408 | 2,813,902 |
| **All** | **181,758** | **1,940,287** | **2,850,546** |

## Band 1 by sub-band (export `20270102-132740-7ec0ab96`)

A 1-strong lead counts once, under its strongest signal: leave-a-message, then hiring receptionist, then phone-only booking.

| Sub-band | AU | CA | US | All |
|---|---:|---:|---:|---:|
| 1-hiring-fresh | 0 | 0 | 0 | 0 |
| 1-strong: leave-a-message | 97 | 16 | 4,002 | 4,115 |
| 1-strong: hiring receptionist | 61 | 42 | 3,760 | 3,863 |
| 1-strong: phone-only booking | 431 | 106 | 32,452 | 32,989 |
| 1-hours | 6,393 | 1,106 | 133,292 | 140,791 |
| **Band 1** | **6,982** | **1,270** | **173,506** | **181,758** |

## Leads with an email (export `20270102-132740-7ec0ab96`)

Email file not written yet.
