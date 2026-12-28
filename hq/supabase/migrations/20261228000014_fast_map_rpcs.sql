-- map_points() and site_addresses() hit the 8 s statement limit for signed-in users: building one big jsonb value
-- (binary conversion of ~44k arrays, spilling to temp) took 3-7 s. Plain json is built as text and is several
-- times faster; PostgREST returns the same JSON to the app. Same columns, same order, same RLS (invoker).
drop function if exists public.map_points();
create function public.map_points() returns json
language sql stable set search_path = public as $$
  select coalesce(json_agg(json_build_array(
    s.site_id, round(s.lat::numeric, 6), round(s.lon::numeric, 6), case when s.tier = 'tier1' then 1 else 2 end,
    s.status, s.territory_id, s.assigned_closer, s.area, s.suburb, s.fits_3bed, coalesce(s.crane_needed_3bed, false),
    coalesce(s.crane_needed_2bed, false), s.has_lead, s.do_not_knock,
    case when s.last_activity_at is null then null else floor(extract(epoch from s.last_activity_at)) end,
    round(s.site_m2), s.rent_3bed_median, s.rent_2bed_median, s.fits_2bed, coalesce(s.ipa, false),
    s.watercare_services, s.bonds_3bed, s.bonds_2bed, s.tags)), '[]'::json)
  from sites s
$$;

drop function if exists public.site_addresses();
create function public.site_addresses() returns json
language sql stable set search_path = public as $$
  select coalesce(json_agg(json_build_array(s.site_id, regexp_replace(s.address, ',?\s*Auckland\s*\d{4}\s*$', ''))), '[]'::json)
  from sites s
$$;

revoke all on function public.map_points() from public, anon;
revoke all on function public.site_addresses() from public, anon;
grant execute on function public.map_points() to authenticated;
grant execute on function public.site_addresses() to authenticated;
