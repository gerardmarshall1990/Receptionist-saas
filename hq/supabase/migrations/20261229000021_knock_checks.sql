-- Knock checks: how far from the house was the closer when they recorded an outcome?
--
-- 1. settings.knock_amber_m / knock_red_m / knock_max_accuracy_m: the flag lines (Settings → Knock checks).
-- 2. site_houses: each site's house reference, the main house outline from its plan as a WGS84 ring [[lng, lat], ...]
--    (filled by scripts/house_refs.py). A site without one is measured to its site point (sites.lat/lon).
-- 3. activities.distance_m / distance_ref: set by a BEFORE INSERT trigger from the activity's GPS (lat/lng): metres to the
--    nearest edge of the house outline (0 inside it) when the site has one ('house'), else to the site point ('site').
--    Whatever a client sends in these columns is overwritten. No GPS = both null. Activities stay append-only: the
--    distance is a fact fixed at insert, from the position the phone reported (offline saves included: recorded_at
--    doesn't matter, the position does).
-- 4. The flag (ok / amber / red / no_gps) is NOT stored: knock_flag() derives it at read time from the stored distance,
--    the stored GPS accuracy and the current Settings, in SQL here and in lib/knock.ts (same rule). Changing a threshold
--    re-evaluates every knock everywhere at once, and every flag can be explained with the numbers it came from.
--      red   : distance > knock_red_m
--      amber : distance > knock_amber_m, or GPS accuracy worse (larger) than knock_max_accuracy_m
--      ok    : otherwise;  no_gps: no position was recorded
-- 5. site_points.visit_*: the site's latest visit by a closer (outcome, time, who, distance, reference, accuracy), kept
--    by a trigger on activities. A visit is any closer activity except an admin note or override; a flyer drop never
--    replaces a door outcome (same rule as sites.status). map_points() sends it as index 27:
--    null (never visited) or [type, epoch s, closer id, metres|null, 'house'|'site'|null, accuracy m|null].
-- 6. knock_checks(p_days): per closer, knocks over the last p_days days (rolling, by recorded time) with ok / amber /
--    red / no-GPS counts and the flagged %; admin only.
-- Idempotent.

-- 1. settings ---------------------------------------------------------------------------------------------------------
alter table public.settings add column if not exists knock_amber_m int not null default 75;
alter table public.settings add column if not exists knock_red_m int not null default 300;
alter table public.settings add column if not exists knock_max_accuracy_m int not null default 100;
alter table public.settings drop constraint if exists settings_knock_check;
alter table public.settings add constraint settings_knock_check
  check (knock_amber_m > 0 and knock_red_m > knock_amber_m and knock_max_accuracy_m > 0);

-- 2. house reference --------------------------------------------------------------------------------------------------
create table if not exists public.site_houses (
  site_id text primary key references public.sites (site_id) on delete cascade,
  ring jsonb not null,                                  -- main house outline, WGS84 [[lng, lat], ...], closed
  updated_at timestamptz not null default now()
);
alter table public.site_houses enable row level security;
drop policy if exists site_houses_read on public.site_houses;
create policy site_houses_read on public.site_houses for select to authenticated using (can_access_site(site_id));
drop policy if exists site_houses_admin on public.site_houses;
create policy site_houses_admin on public.site_houses for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));
revoke all on public.site_houses from anon;
grant select, insert, update, delete on public.site_houses to authenticated;

-- metres from (p_lat, p_lng) to a ring of [lng, lat] (0 inside), or to (p_lat0, p_lon0) when there is no ring.
-- Local flat projection around the site point (WGS84 metres per degree at that latitude): well under 0.1% error at
-- knock distances. Mirrored by lib/knock.ts distanceToRef().
create or replace function public.knock_distance(p_lat0 float8, p_lon0 float8, p_ring jsonb, p_lat float8, p_lng float8)
returns float8 language plpgsql immutable as $$
declare
  ky float8 := 111132.954 - 559.822 * cos(radians(2 * p_lat0)) + 1.175 * cos(radians(4 * p_lat0));
  kx float8 := 111412.84 * cos(radians(p_lat0)) - 93.5 * cos(radians(3 * p_lat0));
  px float8 := (p_lng - p_lon0) * kx;
  py float8 := (p_lat - p_lat0) * ky;
  n int;
  ax float8; ay float8; bx float8; by_ float8; dx float8; dy float8; t float8; d float8;
  best float8 := 'infinity';
  inside boolean := false;
begin
  if p_lat is null or p_lng is null or p_lat0 is null or p_lon0 is null then return null; end if;
  if p_ring is null or jsonb_typeof(p_ring) <> 'array' or jsonb_array_length(p_ring) < 3 then
    return sqrt(px * px + py * py);
  end if;
  n := jsonb_array_length(p_ring);
  for i in 0 .. n - 1 loop
    ax := ((p_ring -> i ->> 0)::float8 - p_lon0) * kx;
    ay := ((p_ring -> i ->> 1)::float8 - p_lat0) * ky;
    bx := ((p_ring -> ((i + 1) % n) ->> 0)::float8 - p_lon0) * kx;
    by_ := ((p_ring -> ((i + 1) % n) ->> 1)::float8 - p_lat0) * ky;
    if (ay > py) <> (by_ > py) and px < (bx - ax) * (py - ay) / (by_ - ay) + ax then inside := not inside; end if;
    dx := bx - ax; dy := by_ - ay;
    t := case when dx * dx + dy * dy = 0 then 0
              else greatest(0, least(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) end;
    d := sqrt((px - ax - t * dx) ^ 2 + (py - ay - t * dy) ^ 2);
    if d < best then best := d; end if;
  end loop;
  return case when inside then 0 else best end;
end $$;

-- the flag rule (lib/knock.ts knockFlag() is the same)
create or replace function public.knock_flag(p_m float8, p_acc float8, p_amber float8, p_red float8, p_acc_max float8)
returns text language sql immutable as $$
  select case when p_m is null then 'no_gps'
              when p_m > p_red then 'red'
              when p_m > p_amber or coalesce(p_acc, 0) > p_acc_max then 'amber'
              else 'ok' end
$$;
grant execute on function public.knock_distance(float8, float8, jsonb, float8, float8) to authenticated;
grant execute on function public.knock_flag(float8, float8, float8, float8, float8) to authenticated;

-- 3. distance on every new activity -----------------------------------------------------------------------------------
alter table public.activities add column if not exists distance_m double precision;
alter table public.activities add column if not exists distance_ref text;
alter table public.activities drop constraint if exists activities_distance_ref_check;
alter table public.activities add constraint activities_distance_ref_check check (distance_ref is null or distance_ref in ('house', 'site'));

create or replace function public.activity_distance() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  s record;
begin
  new.distance_m := null;
  new.distance_ref := null;
  if new.lat is null or new.lng is null then return new; end if;
  select st.lat, st.lon, h.ring into s from sites st left join site_houses h on h.site_id = st.site_id where st.site_id = new.site_id;
  if not found or s.lat is null or s.lon is null then return new; end if;
  new.distance_m := round(knock_distance(s.lat, s.lon, s.ring, new.lat, new.lng)::numeric, 1)::float8;
  new.distance_ref := case when s.ring is not null then 'house' else 'site' end;
  return new;
end $$;
revoke all on function public.activity_distance() from public, anon, authenticated;
drop trigger if exists activity_distance on public.activities;
create trigger activity_distance before insert on public.activities for each row execute function public.activity_distance();

-- older activities (none in production when this shipped): fill the distance once. The append-only guard is lifted for
-- this one statement only, and only these two derived columns are written.
do $$
begin
  if exists (select 1 from public.activities where lat is not null and lng is not null and distance_m is null) then
    alter table public.activities disable trigger activities_no_update;
    update public.activities a set distance_m = round(public.knock_distance(s.lat, s.lon, h.ring, a.lat, a.lng)::numeric, 1)::float8,
      distance_ref = case when h.ring is not null then 'house' else 'site' end
    from public.sites s left join public.site_houses h on h.site_id = s.site_id
    where s.site_id = a.site_id and a.lat is not null and a.lng is not null and a.distance_m is null and s.lat is not null;
    alter table public.activities enable trigger activities_no_update;
  end if;
end $$;

-- 5. latest visit per site in site_points -----------------------------------------------------------------------------
alter table public.site_points add column if not exists visit_type text;
alter table public.site_points add column if not exists visit_at timestamptz;
alter table public.site_points add column if not exists visit_closer uuid;
alter table public.site_points add column if not exists visit_m real;
alter table public.site_points add column if not exists visit_ref text;
alter table public.site_points add column if not exists visit_acc real;

create or replace function public.on_visit_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_at timestamptz := coalesce(new.recorded_at, new.created_at);
  rnk int := case when new.type = 'flyer_delivered' then 0 else 1 end;
begin
  update site_points p set visit_type = new.type::text, visit_at = v_at, visit_closer = new.closer_id,
    visit_m = new.distance_m, visit_ref = new.distance_ref, visit_acc = new.gps_accuracy
  where p.site_id = new.site_id
    and (p.visit_type is null
      or (case when p.visit_type = 'flyer_delivered' then 0 else 1 end) < rnk
      or ((case when p.visit_type = 'flyer_delivered' then 0 else 1 end) = rnk and v_at >= p.visit_at));
  return new;
end $$;
revoke all on function public.on_visit_activity() from public, anon, authenticated;
drop trigger if exists on_visit_activity on public.activities;
create trigger on_visit_activity after insert on public.activities
  for each row when (new.closer_id is not null and new.type::text not in ('admin_note', 'override'))
  execute function public.on_visit_activity();

-- backfill from the log: door outcomes beat flyer drops, then the latest
update public.site_points p set visit_type = v.type, visit_at = v.at, visit_closer = v.closer_id, visit_m = v.distance_m,
  visit_ref = v.distance_ref, visit_acc = v.gps_accuracy
from (select distinct on (site_id) site_id, type::text as type, coalesce(recorded_at, created_at) as at, closer_id,
        distance_m, distance_ref, gps_accuracy
      from public.activities
      where closer_id is not null and type::text not in ('admin_note', 'override')
      order by site_id, (type = 'flyer_delivered'), coalesce(recorded_at, created_at) desc, id desc) v
where v.site_id = p.site_id and p.visit_at is distinct from v.at;

-- map_points: index 27 = latest visit (see 5.), appended; earlier indexes unchanged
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
    case when s.last_door_at is null then null else floor(extract(epoch from s.last_door_at)) end,
    case when s.visit_type is null then null else json_build_array(s.visit_type, floor(extract(epoch from s.visit_at)),
      s.visit_closer, round(s.visit_m), s.visit_ref, round(s.visit_acc)) end)), '[]'::json)
  from site_points s, me
  where me.uid is not null and (me.admin or (s.assigned_closer = me.uid and me.active) or s.territory_id = any (me.terrs))
$$;
revoke all on function public.map_points() from public, anon;
grant execute on function public.map_points() to authenticated;

-- 6. suspicious knocks per closer --------------------------------------------------------------------------------------
create or replace function public.knock_checks(p_days int default 7) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  st settings%rowtype;
  since timestamptz;
  res jsonb;
begin
  if not is_admin() then raise exception 'only an admin can see knock checks'; end if;
  if p_days is null or p_days < 1 or p_days > 366 then raise exception 'days must be 1 to 366'; end if;
  select * into st from settings where id = 1;
  since := now() - make_interval(days => p_days);
  with k as (
    select a.closer_id, knock_flag(a.distance_m, a.gps_accuracy, st.knock_amber_m, st.knock_red_m, st.knock_max_accuracy_m) as f
    from activities a
    where a.closer_id is not null and a.type::text not in ('admin_note', 'override')
      and coalesce(a.recorded_at, a.created_at) >= since and coalesce(a.recorded_at, a.created_at) <= now() + interval '1 day'),
  c as (
    select k.closer_id, p.name, p.active, count(*) as knocks,
      count(*) filter (where f = 'ok') as ok, count(*) filter (where f = 'amber') as amber,
      count(*) filter (where f = 'red') as red, count(*) filter (where f = 'no_gps') as no_gps
    from k join profiles p on p.id = k.closer_id
    group by k.closer_id, p.name, p.active)
  select jsonb_build_object('days', p_days, 'since', since, 'amber_m', st.knock_amber_m, 'red_m', st.knock_red_m,
    'max_accuracy_m', st.knock_max_accuracy_m,
    'closers', coalesce(jsonb_agg(jsonb_build_object('closer_id', closer_id, 'name', name, 'active', active, 'knocks', knocks,
      'ok', ok, 'amber', amber, 'red', red, 'no_gps', no_gps, 'flagged', amber + red, 'with_gps', knocks - no_gps,
      'pct', case when knocks - no_gps > 0 then round(100.0 * (amber + red) / (knocks - no_gps)) end)
      order by amber + red desc, red desc, name), '[]'::jsonb))
  into res from c;
  return res;
end $$;
revoke all on function public.knock_checks(int) from public, anon;
grant execute on function public.knock_checks(int) to authenticated;
