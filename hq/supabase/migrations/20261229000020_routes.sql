-- Closer route automation: saved day routes with carry-over and re-knocks, per-closer route sizes (fixed or Auto),
-- route completion for the dashboard, and the 7am morning briefing emails (log + scheduler).
-- Re-runnable: add column if not exists / create or replace / drop ... if exists.
--
-- How a day route is built (hq/lib/routePlan.ts, run on the server by hq/lib/routeServer.ts):
--   1. carried : the closer's previous route's stops they didn't visit, in their original walking order, if the site
--                is still knockable, still theirs and nobody has recorded a door outcome on it since.
--   2. reknock : sites whose last door outcome is due again (Settings): no answer after reknock_no_answer_days,
--                at most reknock_no_answer_max knocks in total; not now after reknock_not_now_months; renting /
--                landlord pack after reknock_renting_days. Never not interested, no hawkers or do-not-knock.
--   3. new     : never-knocked sites (new / flyer delivered), best deal score first (or the campaign's sort, migration 19).
-- up to the closer's route size; 2 and 3 are walked together nearest-first from the last carried stop.
-- "Visited" = any door outcome (not a flyer drop or admin note) the closer records on that site that NZ day.

-- settings ------------------------------------------------------------------------------------------------------
alter table public.settings alter column closer_route_size set default 50;
update public.settings set closer_route_size = 50 where closer_route_size = 60;   -- only if still on the old default
alter table public.settings
  add column if not exists reknock_no_answer_days int not null default 3 check (reknock_no_answer_days >= 0),
  add column if not exists reknock_no_answer_max int not null default 3 check (reknock_no_answer_max >= 1),
  add column if not exists reknock_not_now_months int not null default 6 check (reknock_not_now_months >= 0),
  add column if not exists reknock_renting_days int not null default 30 check (reknock_renting_days >= 0),
  add column if not exists route_auto_days int not null default 7 check (route_auto_days >= 1),
  add column if not exists route_auto_uplift_pct numeric not null default 20,
  add column if not exists route_auto_min int not null default 30 check (route_auto_min >= 1),
  add column if not exists route_auto_max int not null default 80 check (route_auto_max >= 1),
  add column if not exists perf_flag_pct numeric not null default 50,
  add column if not exists perf_flag_days int not null default 3 check (perf_flag_days >= 1),
  add column if not exists briefing_enabled boolean not null default true,
  add column if not exists briefing_time text not null default '07:00' check (briefing_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column if not exists briefing_days int[] not null default '{1,2,3,4,5}' check (briefing_days <@ '{1,2,3,4,5,6,7}');  -- ISO: 1 = Monday

-- people: route size (null = Settings default), Auto, and the morning email on/off -------------------------------
alter table public.profiles
  add column if not exists route_size int check (route_size between 1 and 500),
  add column if not exists route_auto boolean not null default false,
  add column if not exists briefing_enabled boolean not null default true;

-- closers may edit their own name/phone only (route size, Auto and the briefing switch are admin-only too)
create or replace function public.guard_profile() returns trigger
language plpgsql as $$
begin
  -- no signed-in user = SQL editor / service role (anon has no table privileges)
  if auth.uid() is not null and not is_admin() and (new.role is distinct from old.role or new.active is distinct from old.active
      or new.commission_per_sale is distinct from old.commission_per_sale or new.email is distinct from old.email
      or new.route_size is distinct from old.route_size or new.route_auto is distinct from old.route_auto
      or new.briefing_enabled is distinct from old.briefing_enabled) then
    raise exception 'only an admin can change role, active, email, commission, route size or briefings';
  end if;
  return new;
end $$;

-- routes ----------------------------------------------------------------------------------------------------------
create table if not exists public.routes (
  id uuid primary key default gen_random_uuid(),
  closer_id uuid not null references public.profiles (id) on delete cascade,
  route_date date not null,                              -- NZ calendar day
  size int not null,                                     -- the closer's route size that day
  size_note text not null default '',                    -- why that size ("Auto: 41.0 doors a day + 20% = 49")
  source text not null default 'app' check (source in ('app', 'cron')),
  created_at timestamptz not null default now(),
  unique (closer_id, route_date)
);
create index if not exists routes_day_idx on public.routes (route_date);

create table if not exists public.route_stops (
  route_id uuid not null references public.routes (id) on delete cascade,
  route_date date not null,                              -- copy of routes.route_date: one closer per site per day
  site_id text not null references public.sites (site_id),
  position int not null,
  reason text not null check (reason in ('carried', 'reknock', 'new')),
  reason_detail text not null default '',                -- "Carried over from Mon 28 Dec", "Re-knock: no answer, try 2 of 3"
  reknock_try int,
  carried_from date,
  visited_at timestamptz,
  primary key (route_id, site_id),
  unique (route_date, site_id)
);
create index if not exists route_stops_site_idx on public.route_stops (site_id);

alter table public.routes enable row level security;
alter table public.route_stops enable row level security;
drop policy if exists routes_read on public.routes;
create policy routes_read on public.routes for select to authenticated
  using ((select is_admin()) or closer_id = (select auth.uid()) and (select is_active_user()));
drop policy if exists route_stops_read on public.route_stops;
create policy route_stops_read on public.route_stops for select to authenticated
  using ((select is_admin()) or (select is_active_user()) and route_id in (select id from routes where closer_id = (select auth.uid())));
-- routes are written only by the server (service role) through create_route(), so a closer can't edit their own
revoke all on public.routes, public.route_stops from anon, authenticated;
grant select on public.routes, public.route_stops to authenticated;
grant all on public.routes, public.route_stops to service_role;

-- a door outcome marks the closer's stop on that NZ day as visited (offline saves use the device time)
create or replace function public.route_visit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type in ('flyer_delivered', 'admin_note') or new.closer_id is null then return new; end if;
  update route_stops rs set visited_at = coalesce(rs.visited_at, coalesce(new.recorded_at, new.created_at))
  from routes r
  where r.id = rs.route_id and r.closer_id = new.closer_id and rs.site_id = new.site_id
    and rs.route_date = (coalesce(new.recorded_at, new.created_at) at time zone 'Pacific/Auckland')::date;
  return new;
end $$;
drop trigger if exists route_visit on public.activities;
create trigger route_visit after insert on public.activities for each row execute function public.route_visit();

-- everything the route builder needs for one closer and day, in one call (server only) ---------------------------
-- closer: route size fields; prev: their last route before p_day with each stop's state; sites: every knockable site
-- they can see (new / flyer delivered, plus re-knock statuses queued for them) with the facts for the re-knock rule;
-- taken: sites already on someone else's route that day; doors: door outcomes (distinct sites) per NZ day, 8 weeks.
create or replace function public.route_facts(p_closer uuid, p_day date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me profiles%rowtype;
  prev routes%rowtype;
  res jsonb;
begin
  if auth.uid() is not null and not is_admin() then raise exception 'admin only'; end if;
  select * into me from profiles where id = p_closer;
  if not found then raise exception 'unknown closer'; end if;
  select * into prev from routes where closer_id = p_closer and route_date < p_day order by route_date desc limit 1;

  with vis as (                                         -- sites this closer can see (same rule as can_access_site)
    select s.* from sites s
    where me.active and (s.assigned_closer = p_closer
      or s.territory_id in (select t.id from territories t where t.closer_id = p_closer))),
  knockable as (
    select * from vis where not do_not_knock
      and status in ('new', 'flyer_delivered', 'no_answer', 'not_now', 'renting_landlord_pack')),
  doors as (                                            -- door outcomes on the re-knock sites, newest first
    select a.site_id, a.id, a.type::text as type, a.closer_id, coalesce(a.recorded_at, a.created_at) as at
    from activities a join knockable k using (site_id)
    where k.status in ('no_answer', 'not_now', 'renting_landlord_pack') and a.type not in ('flyer_delivered', 'admin_note')),
  last_door as (select distinct on (site_id) * from doors order by site_id, id desc),
  streak as (                                           -- no-answers since the last other door outcome
    select d.site_id, count(*) filter (where d.type = 'no_answer'
      and d.id > coalesce((select max(o.id) from doors o where o.site_id = d.site_id and o.type <> 'no_answer'), 0)) as n
    from doors d group by d.site_id),
  owner as (                                            -- who a re-knock is queued for
    select k.site_id,
      case when ld.closer_id is not null and exists (
             select 1 from profiles p where p.id = ld.closer_id and p.active
               and (k.assigned_closer = p.id or k.territory_id in (select t.id from territories t where t.closer_id = p.id)))
           then ld.closer_id
           else coalesce((select t.closer_id from territories t join profiles p on p.id = t.closer_id and p.active where t.id = k.territory_id),
                         k.assigned_closer) end as who
    from knockable k left join last_door ld using (site_id)
    where k.status in ('no_answer', 'not_now', 'renting_landlord_pack'))
  select jsonb_build_object(
    'closer', jsonb_build_object('id', me.id, 'name', me.name, 'active', me.active, 'role', me.role,
                                 'route_size', me.route_size, 'route_auto', me.route_auto),
    'prev', case when prev.id is null then null else jsonb_build_object(
      'id', prev.id, 'route_date', prev.route_date,
      'stops', (select coalesce(jsonb_agg(jsonb_build_object(
          'site_id', rs.site_id, 'position', rs.position, 'reason', rs.reason, 'reason_detail', rs.reason_detail,
          'reknock_try', rs.reknock_try, 'carried_from', rs.carried_from, 'visited', rs.visited_at is not null,
          'knocked_since', exists (select 1 from activities a where a.site_id = rs.site_id
            and a.type not in ('flyer_delivered', 'admin_note')
            and coalesce(a.recorded_at, a.created_at) >= (prev.route_date::timestamp at time zone 'Pacific/Auckland')))
        order by rs.position), '[]') from route_stops rs where rs.route_id = prev.id)) end,
    'sites', (select coalesce(jsonb_agg(jsonb_build_object(
        'site_id', k.site_id, 'address', k.address, 'suburb', k.suburb, 'lat', k.lat, 'lon', k.lon, 'tier', k.tier, 'territory_id', k.territory_id,
        'status', k.status, 'do_not_knock', k.do_not_knock, 'fits_3bed', k.fits_3bed, 'fits_2bed', k.fits_2bed,
        'crane_needed_3bed', k.crane_needed_3bed, 'crane_needed_2bed', k.crane_needed_2bed,
        'rent_3bed_median', k.rent_3bed_median, 'rent_2bed_median', k.rent_2bed_median, 'site_m2', k.site_m2,
        'ipa', k.ipa, 'watercare_services', k.watercare_services, 'bonds_3bed', k.bonds_3bed, 'bonds_2bed', k.bonds_2bed,
        'last_type', ld.type, 'last_at', ld.at, 'last_closer', ld.closer_id, 'no_answer_streak', coalesce(st.n, 0))), '[]')
      from knockable k left join last_door ld using (site_id) left join streak st using (site_id)
      left join owner o using (site_id)
      where k.lat is not null and k.lon is not null
        and (k.status in ('new', 'flyer_delivered') or o.who = p_closer)),
    -- campaign sorts (migration 19: campaigns.sort, e.g. "score:desc") of the closer's territories: new stops follow it
    'campaigns', (select coalesce(jsonb_agg(jsonb_build_object('territory_id', t.id, 'campaign_id', c.id, 'name', c.name, 'sort', c.sort)), '[]')
                  from territories t join campaigns c on c.id = t.campaign_id
                  where t.closer_id = p_closer and nullif(c.sort, '') is not null),
    'taken', (select coalesce(jsonb_agg(rs.site_id), '[]') from route_stops rs join routes r on r.id = rs.route_id
              where rs.route_date = p_day and r.closer_id <> p_closer),
    'doors', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'doors', n) order by d), '[]') from (
      select (coalesce(a.recorded_at, a.created_at) at time zone 'Pacific/Auckland')::date as d, count(distinct a.site_id) as n
      from activities a
      where a.closer_id = p_closer and a.type not in ('flyer_delivered', 'admin_note')
        and a.created_at >= (p_day - 57)::timestamp and coalesce(a.recorded_at, a.created_at) < (p_day::timestamp at time zone 'Pacific/Auckland')
      group by 1) x where d >= p_day - 56)
  ) into res;
  return res;
end $$;

-- save a built route once per closer and day (server only). A second call for the same day returns the existing
-- route untouched; a site already on another closer's route that day is skipped. Positions are renumbered 1..n.
create or replace function public.create_route(p_closer uuid, p_day date, p_size int, p_size_note text, p_stops jsonb,
                                               p_source text default 'app') returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if auth.uid() is not null and not is_admin() then raise exception 'admin only'; end if;
  insert into routes (closer_id, route_date, size, size_note, source)
  values (p_closer, p_day, p_size, coalesce(p_size_note, ''), coalesce(p_source, 'app'))
  on conflict (closer_id, route_date) do nothing
  returning id into rid;
  if rid is null then
    select id into rid from routes where closer_id = p_closer and route_date = p_day;
    return rid;
  end if;
  insert into route_stops (route_id, route_date, site_id, position, reason, reason_detail, reknock_try, carried_from)
  select rid, p_day, x.site_id, x.position, x.reason, coalesce(x.reason_detail, ''), x.reknock_try, x.carried_from
  from jsonb_to_recordset(coalesce(p_stops, '[]')) as x(site_id text, position int, reason text, reason_detail text,
                                                         reknock_try int, carried_from date)
  where exists (select 1 from sites s where s.site_id = x.site_id)
  order by x.position
  on conflict do nothing;
  update route_stops rs set position = n.rn
  from (select site_id, row_number() over (order by position) as rn from route_stops where route_id = rid) n
  where rs.route_id = rid and rs.site_id = n.site_id and rs.position <> n.rn;
  -- a site already knocked by this closer earlier that day counts as visited
  update route_stops rs set visited_at = a.at
  from (select site_id, min(coalesce(recorded_at, created_at)) as at from activities
        where closer_id = p_closer and type not in ('flyer_delivered', 'admin_note')
          and (coalesce(recorded_at, created_at) at time zone 'Pacific/Auckland')::date = p_day group by site_id) a
  where rs.route_id = rid and rs.site_id = a.site_id;
  return rid;
end $$;

-- per closer per NZ day: stops on their route, stops visited, doors completed (distinct sites with a door outcome).
-- Admins (dashboard, Team page) and the server. Days with neither a route nor a door are left out.
create or replace function public.closer_days(p_from date, p_to date)
returns table (closer_id uuid, day date, stops int, visited int, doors int)
language sql stable security definer set search_path = public as $$
  with ok as (select auth.uid() is null or is_admin() as y),
  r as (
    select r.closer_id, r.route_date as day, count(rs.site_id)::int as stops, count(rs.visited_at)::int as visited
    from routes r left join route_stops rs on rs.route_id = r.id
    where r.route_date between p_from and p_to group by 1, 2),
  d as (
    select a.closer_id, (coalesce(a.recorded_at, a.created_at) at time zone 'Pacific/Auckland')::date as day,
           count(distinct a.site_id)::int as doors
    from activities a
    where a.closer_id is not null and a.type not in ('flyer_delivered', 'admin_note')
      and a.created_at >= (p_from - 1)::timestamp and a.created_at < (p_to + 2)::timestamp
    group by 1, 2)
  select coalesce(r.closer_id, d.closer_id), coalesce(r.day, d.day), coalesce(r.stops, 0), coalesce(r.visited, 0), coalesce(d.doors, 0)
  from r full join d on d.closer_id = r.closer_id and d.day = r.day
  where (select y from ok) and coalesce(r.day, d.day) between p_from and p_to
  order by 1, 2
$$;

-- morning briefings ------------------------------------------------------------------------------------------------
-- One row per recipient per NZ day and kind: the email as generated (rendered on Settings), and what happened to it.
-- status: pending (being built) / sending / sent / failed / preview (no email provider or BRIEFINGS_LIVE not set).
create table if not exists public.briefings (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  kind text not null check (kind in ('closer', 'admin')),
  recipient uuid not null references public.profiles (id) on delete cascade,
  email text,
  subject text not null default '',
  html text not null default '',
  body_text text not null default '',
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'preview')),
  attempts int not null default 0,
  provider_id text,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (day, recipient, kind)
);
create index if not exists briefings_day_idx on public.briefings (day desc);
alter table public.briefings enable row level security;
drop policy if exists briefings_admin_read on public.briefings;
create policy briefings_admin_read on public.briefings for select to authenticated using ((select is_admin()));
revoke all on public.briefings from anon, authenticated;
grant select on public.briefings to authenticated;
grant all on public.briefings to service_role;

-- claim the right to build/send one recipient's briefing for the day: true at most once per real send.
-- A new row is claimed. When live, a row left as a preview (provider not set up yet that morning) or a failed send
-- (under 3 attempts) is claimed again. p_force (Settings "Generate now" in preview) rebuilds today's previews.
create or replace function public.claim_briefing(p_day date, p_recipient uuid, p_kind text, p_live boolean, p_force boolean default false)
returns uuid
language plpgsql security definer set search_path = public as $$
declare bid uuid;
begin
  if auth.uid() is not null then raise exception 'server only'; end if;
  insert into briefings (day, recipient, kind) values (p_day, p_recipient, p_kind) on conflict (day, recipient, kind) do nothing;
  update briefings set status = 'sending', attempts = attempts + 1, error = null
  where day = p_day and recipient = p_recipient and kind = p_kind
    and (status = 'pending'
         or p_live and status in ('preview', 'failed') and attempts < 3
         or p_force and not p_live and status = 'preview')
  returning id into bid;
  return bid;
end $$;

revoke execute on function public.route_facts(uuid, date) from public, anon, authenticated;
revoke execute on function public.create_route(uuid, date, int, text, jsonb, text) from public, anon, authenticated;
revoke execute on function public.claim_briefing(date, uuid, text, boolean, boolean) from public, anon, authenticated;
revoke execute on function public.closer_days(date, date) from public, anon;
grant execute on function public.route_facts(uuid, date) to service_role;
grant execute on function public.create_route(uuid, date, int, text, jsonb, text) to service_role;
grant execute on function public.claim_briefing(date, uuid, text, boolean, boolean) to service_role;
grant execute on function public.closer_days(date, date) to authenticated, service_role;

-- scheduler: every 15 minutes pg_cron asks the app whether it's time (the app checks NZ time, the day and whether
-- today's briefings went out). The shared secret lives in Supabase Vault ('hq_cron_secret') and in Vercel (CRON_SECRET).
-- Skipped where pg_cron / pg_net aren't available (local Postgres, tests).
do $outer$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and exists (select 1 from pg_namespace where nspname = 'vault') then
    create extension if not exists pg_net with schema extensions;
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('hq-briefings', '*/15 * * * *', $cmd$
      select net.http_post(
        url := 'https://plus-one-hq.vercel.app/api/cron/briefings',
        headers := jsonb_build_object('content-type', 'application/json',
          'x-cron-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'hq_cron_secret'), '')),
        body := '{}'::jsonb,
        timeout_milliseconds := 60000)
    $cmd$);
  end if;
end $outer$;
