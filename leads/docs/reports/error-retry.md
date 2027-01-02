# Crawl error retry pass

Owner request (2026-12-28): after the US waves, re-crawl sites that failed with a transient error (connect/timeout/read/protocol, 5xx), slower (4 s per-site delay, 40 s timeout, 48 sites at once), at most 2 extra tries per site. Robots blocks, WAF blocks, 404/410 and robots.txt 429 are never retried. Counts only.

- **Status:** final (export `20270102-132740-7ec0ab96`)
- **Pass 1** (2026-12-31 18:11 UTC): 826,991 errored sites eligible, 530,810 retired (domain does not exist), 296,181 re-crawled
- **Pass 2** (2027-01-01 15:00 UTC): 199,312 errored sites eligible, 480 retired (domain does not exist), 198,832 re-crawled
- **Domains that no longer exist (retired):** 531,290
- **Re-crawled sites, outcome:** error 200,457, done 77,154, offsite 9,310, blocked 4,311, robots_disallowed 3,942, parked 527
- **Sites recovered (crawled OK):** 77,154 (83,858 businesses)
- **New Band 1 leads from recovered sites:** 4,981 (AU 145, CA 30, US 4,806)
