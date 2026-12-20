-- $0 cloud mode (owner, 2026-12-20): saved pages are deleted once a site is extracted; signals, evidence
-- quotes and source URLs stay in Postgres. A pruned site is never re-extracted (there is nothing to read,
-- and an empty extraction would wipe its evidence) until it is crawled again (updated_at moves past it).
alter table crawl_sites add column if not exists pages_pruned_at timestamptz;
