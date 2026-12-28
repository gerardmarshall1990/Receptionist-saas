-- The map payload reads a narrow copy of the sites table. sites rows are ~2 kB (rent and IPA source text, links),
-- so map_points() scanned 90 MB; on a small instance that falls out of memory and a cold call ran past the 8 s
-- statement limit ("Couldn't load sites"). site_points holds only the map columns (~7 MB), kept in step by a trigger.
-- map_points()/site_addresses() are security definer and apply exactly the sites_read rule themselves.
create table if not exists public.site_points (
  site_id text primary key references public.sites (site_id) on delete cascade,
  lat double precision, lon double precision, tier text, status text, territory_id uuid, assigned_closer uuid,
  area text, suburb text, fits_3bed boolean, crane_needed_3bed boolean, crane_needed_2bed boolean, has_lead boolean,
  do_not_knock boolean, last_activity_at timestamptz, site_m2 numeric, rent_3bed_median numeric, rent_2bed_median numeric,
  fits_2bed boolean, ipa boolean, watercare_services text, bonds_3bed numeric, bonds_2bed numeric, tags text[], short_address text
);
alter table public.site_points enable row level security;   -- no policies: read only through the functions below
revoke all on public.site_points from anon, authenticated;
create index if not exists site_points_territory on public.site_points (territory_id);
create index if not exists site_points_closer on public.site_points (assigned_closer);

create or replace function public.sync_site_point() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into site_points values (
    new.site_id, new.lat, new.lon, new.tier, new.status, new.territory_id, new.assigned_closer, new.area, new.suburb,
    new.fits_3bed, new.crane_needed_3bed, new.crane_needed_2bed, new.has_lead, new.do_not_knock, new.last_activity_at,
    new.site_m2, new.rent_3bed_median, new.rent_2bed_median, new.fits_2bed, new.ipa, new.watercare_services,
    new.bonds_3bed, new.bonds_2bed, new.tags, regexp_replace(new.address, ',?\s*Auckland\s*\d{4}\s*$', ''))
  on conflict (site_id) do update set
    lat = excluded.lat, lon = excluded.lon, tier = excluded.tier, status = excluded.status, territory_id = excluded.territory_id,
    assigned_closer = excluded.assigned_closer, area = excluded.area, suburb = excluded.suburb, fits_3bed = excluded.fits_3bed,
    crane_needed_3bed = excluded.crane_needed_3bed, crane_needed_2bed = excluded.crane_needed_2bed, has_lead = excluded.has_lead,
    do_not_knock = excluded.do_not_knock, last_activity_at = excluded.last_activity_at, site_m2 = excluded.site_m2,
    rent_3bed_median = excluded.rent_3bed_median, rent_2bed_median = excluded.rent_2bed_median, fits_2bed = excluded.fits_2bed,
    ipa = excluded.ipa, watercare_services = excluded.watercare_services, bonds_3bed = excluded.bonds_3bed,
    bonds_2bed = excluded.bonds_2bed, tags = excluded.tags, short_address = excluded.short_address;
  return null;
end $$;
drop trigger if exists sites_sync_point on public.sites;
create trigger sites_sync_point after insert or update on public.sites for each row execute function public.sync_site_point();

-- backfill directly (not through an update of sites, which would fire its other triggers)
insert into public.site_points
select site_id, lat, lon, tier, status, territory_id, assigned_closer, area, suburb, fits_3bed, crane_needed_3bed,
  crane_needed_2bed, has_lead, do_not_knock, last_activity_at, site_m2, rent_3bed_median, rent_2bed_median, fits_2bed, ipa,
  watercare_services, bonds_3bed, bonds_2bed, tags, regexp_replace(address, ',?\s*Auckland\s*\d{4}\s*$', '')
from public.sites on conflict (site_id) do nothing;
analyze public.site_points;

-- both functions apply the sites_read rule: admin, or assigned to me while active, or in one of my territories
drop function if exists public.map_points();
create function public.map_points() returns json
language sql stable security definer set search_path = public as $$
  with me as materialized (select is_admin() as admin, auth.uid() as uid, is_active_user() as active,
                     coalesce((select array_agg(t) from my_territory_ids() t), '{}') as terrs)
  select coalesce(json_agg(json_build_array(
    s.site_id, round(s.lat::numeric, 6), round(s.lon::numeric, 6), case when s.tier = 'tier1' then 1 else 2 end,
    s.status, s.territory_id, s.assigned_closer, s.area, s.suburb, s.fits_3bed, coalesce(s.crane_needed_3bed, false),
    coalesce(s.crane_needed_2bed, false), s.has_lead, s.do_not_knock,
    case when s.last_activity_at is null then null else floor(extract(epoch from s.last_activity_at)) end,
    round(s.site_m2), s.rent_3bed_median, s.rent_2bed_median, s.fits_2bed, coalesce(s.ipa, false),
    s.watercare_services, s.bonds_3bed, s.bonds_2bed, s.tags)), '[]'::json)
  from site_points s, me
  where me.uid is not null and (me.admin or (s.assigned_closer = me.uid and me.active) or s.territory_id = any (me.terrs))
$$;

drop function if exists public.site_addresses();
create function public.site_addresses() returns json
language sql stable security definer set search_path = public as $$
  with me as materialized (select is_admin() as admin, auth.uid() as uid, is_active_user() as active,
                     coalesce((select array_agg(t) from my_territory_ids() t), '{}') as terrs)
  select coalesce(json_agg(json_build_array(s.site_id, s.short_address)), '[]'::json)
  from site_points s, me
  where me.uid is not null and (me.admin or (s.assigned_closer = me.uid and me.active) or s.territory_id = any (me.terrs))
$$;

revoke all on function public.map_points() from public, anon;
revoke all on function public.site_addresses() from public, anon;
grant execute on function public.map_points() to authenticated;
grant execute on function public.site_addresses() to authenticated;
revoke all on function public.sync_site_point() from public, anon, authenticated;
