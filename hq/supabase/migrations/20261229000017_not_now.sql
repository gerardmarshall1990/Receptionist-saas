-- New door outcome "Not now" (homeowner interested later). Re-knocked after Settings' re-knock interval.
alter type public.activity_type add value if not exists 'not_now' after 'not_interested';
alter table public.sites drop constraint if exists sites_status_check;
alter table public.sites add constraint sites_status_check check (status in (
  'new', 'flyer_delivered', 'knocked', 'no_answer', 'not_interested', 'not_now', 'renting_landlord_pack',
  'no_hawkers', 'lead', 'visit_booked', 'signed'));
