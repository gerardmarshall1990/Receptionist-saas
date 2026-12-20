-- Dial bands (owner, 2026-12-20): exports tag every lead 1-strong / 1-hours / 2 and call outcomes carry
-- the band the lead was dialled from, so conversion is measured per signal.
alter table outcomes add column if not exists dial_band text;
create index if not exists outcomes_dial_band_idx on outcomes (dial_band);

-- Band 2 (weak signals only, test arm) rows are exported to their own file and audited with their record.
alter table export_items drop constraint if exists export_items_status_check;
alter table export_items add constraint export_items_status_check
  check (status in ('pass', 'blocked', 'pending', 'band2'));
alter table export_items drop constraint if exists export_items_row_check;
alter table export_items add constraint export_items_row_check
  check ((status = 'pass' and row is not null) or (status = 'blocked' and row is null)
         or status = 'pending' or (status = 'band2' and row is not null));
