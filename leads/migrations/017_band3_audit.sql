-- Band 3 (no signal found) is audited like bands 1 and 2, so every call outcome records its band
-- (owner, 2026-12-21). Its audit row is compact: who was handed out, under which band.
alter table export_items drop constraint if exists export_items_status_check;
alter table export_items add constraint export_items_status_check
  check (status in ('pass', 'blocked', 'pending', 'band2', 'band3'));
alter table export_items drop constraint if exists export_items_row_check;
alter table export_items add constraint export_items_row_check
  check ((status = 'pass' and row is not null) or (status = 'blocked' and row is null)
         or status = 'pending' or (status in ('band2', 'band3') and row is not null));
