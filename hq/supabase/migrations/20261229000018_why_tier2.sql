-- Why Tier 2: the first Tier 1 rule a Tier 2 site fails, and how many (scripts/why_tier2.py; codes in lib/tier2.ts).
alter table public.sites add column if not exists t2_reason text;
alter table public.sites add column if not exists t2_fail_count smallint;
alter table public.site_points add column if not exists t2_reason text;
alter table public.site_points add column if not exists t2_fail_count smallint;
create index if not exists sites_t2_reason_idx on public.sites (t2_reason);

create or replace function public.sync_site_point() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into site_points (site_id, lat, lon, tier, status, territory_id, assigned_closer, area, suburb, fits_3bed,
    crane_needed_3bed, crane_needed_2bed, has_lead, do_not_knock, last_activity_at, site_m2, rent_3bed_median,
    rent_2bed_median, fits_2bed, ipa, watercare_services, bonds_3bed, bonds_2bed, tags, short_address, t2_reason, t2_fail_count)
  values (
    new.site_id, new.lat, new.lon, new.tier, new.status, new.territory_id, new.assigned_closer, new.area, new.suburb,
    new.fits_3bed, new.crane_needed_3bed, new.crane_needed_2bed, new.has_lead, new.do_not_knock, new.last_activity_at,
    new.site_m2, new.rent_3bed_median, new.rent_2bed_median, new.fits_2bed, new.ipa, new.watercare_services,
    new.bonds_3bed, new.bonds_2bed, new.tags, regexp_replace(new.address, ',?\s*Auckland\s*\d{4}\s*$', ''),
    new.t2_reason, new.t2_fail_count)
  on conflict (site_id) do update set
    lat = excluded.lat, lon = excluded.lon, tier = excluded.tier, status = excluded.status, territory_id = excluded.territory_id,
    assigned_closer = excluded.assigned_closer, area = excluded.area, suburb = excluded.suburb, fits_3bed = excluded.fits_3bed,
    crane_needed_3bed = excluded.crane_needed_3bed, crane_needed_2bed = excluded.crane_needed_2bed, has_lead = excluded.has_lead,
    do_not_knock = excluded.do_not_knock, last_activity_at = excluded.last_activity_at, site_m2 = excluded.site_m2,
    rent_3bed_median = excluded.rent_3bed_median, rent_2bed_median = excluded.rent_2bed_median, fits_2bed = excluded.fits_2bed,
    ipa = excluded.ipa, watercare_services = excluded.watercare_services, bonds_3bed = excluded.bonds_3bed,
    bonds_2bed = excluded.bonds_2bed, tags = excluded.tags, short_address = excluded.short_address,
    t2_reason = excluded.t2_reason, t2_fail_count = excluded.t2_fail_count;
  return null;
end $$;

-- map_points: index 24 = t2_reason, 25 = t2_fail_count (appended; earlier indexes unchanged)
create or replace function public.map_points() returns json
language sql stable security definer set search_path = public as $$
  with me as materialized (select is_admin() as admin, auth.uid() as uid, is_active_user() as active,
                     coalesce((select array_agg(t) from my_territory_ids() t), '{}') as terrs)
  select coalesce(json_agg(json_build_array(
    s.site_id, round(s.lat::numeric, 6), round(s.lon::numeric, 6), case when s.tier = 'tier1' then 1 else 2 end,
    s.status, s.territory_id, s.assigned_closer, s.area, s.suburb, s.fits_3bed, coalesce(s.crane_needed_3bed, false),
    coalesce(s.crane_needed_2bed, false), s.has_lead, s.do_not_knock,
    case when s.last_activity_at is null then null else floor(extract(epoch from s.last_activity_at)) end,
    round(s.site_m2), s.rent_3bed_median, s.rent_2bed_median, s.fits_2bed, coalesce(s.ipa, false),
    s.watercare_services, s.bonds_3bed, s.bonds_2bed, s.tags, s.t2_reason, s.t2_fail_count)), '[]'::json)
  from site_points s, me
  where me.uid is not null and (me.admin or (s.assigned_closer = me.uid and me.active) or s.territory_id = any (me.terrs))
$$;
