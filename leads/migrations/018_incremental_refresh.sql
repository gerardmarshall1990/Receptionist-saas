-- Incremental refresh (2026-12-24): score and export re-process only businesses whose row changed
-- since their last run, found through this index (extract, loads and the score bump updated_at;
-- the index only ever grows at its right edge, so it adds little write cost).
create index if not exists businesses_updated_at_idx on businesses (updated_at);

-- An incremental export audits only rows whose entry changed, and `removed` (no record) for a
-- business no longer handed out. Added NOT VALID: existing rows already satisfy the old rule.
alter table export_items drop constraint if exists export_items_status_check;
alter table export_items add constraint export_items_status_check
  check (status in ('pass', 'blocked', 'pending', 'band2', 'band3', 'removed')) not valid;
alter table export_items drop constraint if exists export_items_row_check;
alter table export_items add constraint export_items_row_check
  check ((status = 'pass' and row is not null) or (status in ('blocked', 'removed') and row is null)
         or status = 'pending' or (status in ('band2', 'band3') and row is not null)) not valid;
