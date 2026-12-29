-- Campaign builder + "last knocked".
--
-- 1. sites.last_door_at: when a person (closer or admin) last recorded a door outcome at the site: any activity with a
--    closer_id that is not a flyer drop, an admin note or an override. last_activity_at can't answer "last knocked more
--    than 6 months ago" because a flyer drop (or an admin note) moves it. Kept by its own trigger on activities, so
--    on_activity() (status, do_not_knock, last_activity_at) is left exactly as it is for other migrations to change.
--    Copied into site_points and sent by map_points() as index 26 (epoch seconds; earlier indexes unchanged).
-- 2. campaigns.filter / sort / view_id / view_name / overlap / created_by: what a campaign was built from, so every
--    site in it is explainable, and the order closers' routes should use.
-- 3. create_campaign(): campaign + territories + sites.territory_id in one transaction, admin only.
-- Idempotent.

-- 1. last door contact -----------------------------------------------------------------------------------------
alter table public.sites add column if not exists last_door_at timestamptz;
alter table public.site_points add column if not exists last_door_at timestamptz;

create or replace function public.on_door_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('hq.internal', 'on', true);
  update sites set last_door_at = greatest(coalesce(last_door_at, '-infinity'), coalesce(new.recorded_at, new.created_at))
  where site_id = new.site_id
    and last_door_at is distinct from greatest(coalesce(last_door_at, '-infinity'), coalesce(new.recorded_at, new.created_at));
  perform set_config('hq.internal', 'off', true);
  return new;
end $$;
revoke all on function public.on_door_activity() from public, anon, authenticated;
drop trigger if exists on_door_activity on public.activities;
create trigger on_door_activity after insert on public.activities
  for each row when (new.closer_id is not null and new.type::text not in ('flyer_delivered', 'admin_note', 'override'))
  execute function public.on_door_activity();

create or replace function public.sync_site_point() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into site_points (site_id, lat, lon, tier, status, territory_id, assigned_closer, area, suburb, fits_3bed,
    crane_needed_3bed, crane_needed_2bed, has_lead, do_not_knock, last_activity_at, site_m2, rent_3bed_median,
    rent_2bed_median, fits_2bed, ipa, watercare_services, bonds_3bed, bonds_2bed, tags, short_address, t2_reason, t2_fail_count,
    last_door_at)
  values (
    new.site_id, new.lat, new.lon, new.tier, new.status, new.territory_id, new.assigned_closer, new.area, new.suburb,
    new.fits_3bed, new.crane_needed_3bed, new.crane_needed_2bed, new.has_lead, new.do_not_knock, new.last_activity_at,
    new.site_m2, new.rent_3bed_median, new.rent_2bed_median, new.fits_2bed, new.ipa, new.watercare_services,
    new.bonds_3bed, new.bonds_2bed, new.tags, regexp_replace(new.address, ',?\s*Auckland\s*\d{4}\s*$', ''),
    new.t2_reason, new.t2_fail_count, new.last_door_at)
  on conflict (site_id) do update set
    lat = excluded.lat, lon = excluded.lon, tier = excluded.tier, status = excluded.status, territory_id = excluded.territory_id,
    assigned_closer = excluded.assigned_closer, area = excluded.area, suburb = excluded.suburb, fits_3bed = excluded.fits_3bed,
    crane_needed_3bed = excluded.crane_needed_3bed, crane_needed_2bed = excluded.crane_needed_2bed, has_lead = excluded.has_lead,
    do_not_knock = excluded.do_not_knock, last_activity_at = excluded.last_activity_at, site_m2 = excluded.site_m2,
    rent_3bed_median = excluded.rent_3bed_median, rent_2bed_median = excluded.rent_2bed_median, fits_2bed = excluded.fits_2bed,
    ipa = excluded.ipa, watercare_services = excluded.watercare_services, bonds_3bed = excluded.bonds_3bed,
    bonds_2bed = excluded.bonds_2bed, tags = excluded.tags, short_address = excluded.short_address,
    t2_reason = excluded.t2_reason, t2_fail_count = excluded.t2_fail_count, last_door_at = excluded.last_door_at;
  return null;
end $$;

-- backfill from the activity log (the update fires sync_site_point, which copies it into site_points)
do $$
begin
  perform set_config('hq.internal', 'on', true);
  update public.sites s set last_door_at = a.at
  from (select site_id, max(coalesce(recorded_at, created_at)) as at from public.activities
        where closer_id is not null and type::text not in ('flyer_delivered', 'admin_note', 'override') group by site_id) a
  where a.site_id = s.site_id and s.last_door_at is distinct from a.at;
  perform set_config('hq.internal', 'off', true);
end $$;
update public.site_points p set last_door_at = s.last_door_at
from public.sites s where s.site_id = p.site_id and p.last_door_at is distinct from s.last_door_at;

-- map_points: index 26 = last_door_at (epoch seconds), appended; earlier indexes unchanged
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
    s.watercare_services, s.bonds_3bed, s.bonds_2bed, s.tags, s.t2_reason, s.t2_fail_count,
    case when s.last_door_at is null then null else floor(extract(epoch from s.last_door_at)) end)), '[]'::json)
  from site_points s, me
  where me.uid is not null and (me.admin or (s.assigned_closer = me.uid and me.active) or s.territory_id = any (me.terrs))
$$;
revoke all on function public.map_points() from public, anon;
grant execute on function public.map_points() to authenticated;

-- 2. what a campaign was built from -----------------------------------------------------------------------------
alter table public.campaigns add column if not exists filter jsonb not null default '{}'::jsonb;  -- map/list URL filters
alter table public.campaigns add column if not exists sort text;                  -- list sort, e.g. "score:desc"
alter table public.campaigns add column if not exists view_id uuid references public.saved_views (id) on delete set null;
alter table public.campaigns add column if not exists view_name text;             -- the saved view's name when built
alter table public.campaigns add column if not exists overlap text;               -- sites already in an active campaign: move | skip
alter table public.campaigns add column if not exists created_by uuid references public.profiles (id) on delete set null;
alter table public.campaigns drop constraint if exists campaigns_overlap_check;
alter table public.campaigns add constraint campaigns_overlap_check check (overlap is null or overlap in ('move', 'skip'));

-- 3. create_campaign --------------------------------------------------------------------------------------------
-- p: { name, tier?, area?, start_date?, end_date?, target_sales?, filter?, sort?, view_id?, overlap?: 'move'|'skip',
--      territories: [{ name, colour?, polygon?, closer_id?, site_ids: [..] }] }
-- A site is "in an active campaign" when its territory belongs to a campaign with no end date or one ending today or
-- later (NZ date). Such sites need p.overlap: 'move' puts them in the new campaign, 'skip' leaves them where they are.
-- Sites in any other territory (no campaign, or an ended one) move. Everything happens in this one transaction.
create or replace function public.create_campaign(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Pacific/Auckland')::date;
  cid uuid;
  tid uuid;
  t jsonb;
  ids text[];
  all_ids text[] := '{}';
  busy text[];
  n_sites int := 0;
  n_moved int := 0;
  n_skipped int := 0;
  n_terr int := 0;
  n int;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_overlap text := nullif(p ->> 'overlap', '');
  v_closer uuid;
begin
  if not is_admin() then raise exception 'only an admin can create a campaign'; end if;
  if v_name = '' then raise exception 'give the campaign a name'; end if;
  if jsonb_typeof(p -> 'territories') is distinct from 'array' or jsonb_array_length(p -> 'territories') = 0 then
    raise exception 'split the campaign into at least one territory';
  end if;
  if v_overlap is not null and v_overlap not in ('move', 'skip') then raise exception 'overlap must be move or skip'; end if;
  if (p ->> 'start_date') is not null and (p ->> 'end_date') is not null and (p ->> 'end_date')::date < (p ->> 'start_date')::date then
    raise exception 'the end date is before the start date';
  end if;

  -- every site once, and every site must exist
  select coalesce(array_agg(x), '{}') into all_ids
  from jsonb_array_elements(p -> 'territories') e, jsonb_array_elements_text(coalesce(e -> 'site_ids', '[]')) x;
  if cardinality(all_ids) = 0 then raise exception 'the campaign has no sites'; end if;
  if cardinality(all_ids) <> (select count(distinct x) from unnest(all_ids) x) then raise exception 'a site is in two territories'; end if;
  select count(*) into n from unnest(all_ids) x where not exists (select 1 from sites s where s.site_id = x);
  if n > 0 then raise exception '% site(s) not found', n; end if;

  -- sites already in another active campaign
  select coalesce(array_agg(s.site_id), '{}') into busy
  from sites s join territories tr on tr.id = s.territory_id join campaigns c on c.id = tr.campaign_id
  where s.site_id = any (all_ids) and (c.end_date is null or c.end_date >= today);
  if cardinality(busy) > 0 and v_overlap is null then
    raise exception '% site(s) are already in an active campaign: choose move or skip', cardinality(busy);
  end if;

  insert into campaigns (name, tier, area, start_date, end_date, target_sales, filter, sort, view_id, view_name, overlap, created_by)
  values (v_name,
    coalesce(nullif(p ->> 'tier', ''), 'all'), nullif(p ->> 'area', ''),
    coalesce((p ->> 'start_date')::date, today), (p ->> 'end_date')::date, coalesce((p ->> 'target_sales')::int, 0),
    coalesce(p -> 'filter', '{}'::jsonb), nullif(p ->> 'sort', ''), nullif(p ->> 'view_id', '')::uuid,
    (select sv.name from saved_views sv where sv.id = nullif(p ->> 'view_id', '')::uuid),
    case when cardinality(busy) > 0 then v_overlap end, auth.uid())
  returning id into cid;

  for t in select * from jsonb_array_elements(p -> 'territories') loop
    v_closer := nullif(t ->> 'closer_id', '')::uuid;
    if v_closer is not null and not exists (select 1 from profiles where id = v_closer and active) then
      raise exception 'closer % is not an active team member', v_closer;
    end if;
    if btrim(coalesce(t ->> 'name', '')) = '' then raise exception 'every territory needs a name'; end if;
    select coalesce(array_agg(x), '{}') into ids from jsonb_array_elements_text(coalesce(t -> 'site_ids', '[]')) x;
    if v_overlap = 'skip' then
      n_skipped := n_skipped + (select count(*) from unnest(ids) x where x = any (busy));
      ids := array(select x from unnest(ids) x where not (x = any (busy)));
    end if;
    insert into territories (name, polygon, closer_id, campaign_id, colour)
    values (btrim(t ->> 'name'), t -> 'polygon', v_closer, cid, coalesce(nullif(t ->> 'colour', ''), '#1F4D3A'))
    returning id into tid;
    n_terr := n_terr + 1;
    n_moved := n_moved + (select count(*) from unnest(ids) x where x = any (busy));
    update sites set territory_id = tid where site_id = any (ids);
    get diagnostics n = row_count;
    n_sites := n_sites + n;
  end loop;

  return jsonb_build_object('campaign_id', cid, 'territories', n_terr, 'sites', n_sites, 'moved', n_moved, 'skipped', n_skipped);
end $$;
revoke all on function public.create_campaign(jsonb) from public, anon;
grant execute on function public.create_campaign(jsonb) to authenticated;
