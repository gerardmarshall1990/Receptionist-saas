-- Error retry pass after the US waves (owner, 2026-12-28): at most 2 extra tries per errored site,
-- slower and with a longer timeout (leads crawl retry-queue). Counts the passes a site was in.
alter table crawl_sites add column if not exists error_retries smallint not null default 0;
