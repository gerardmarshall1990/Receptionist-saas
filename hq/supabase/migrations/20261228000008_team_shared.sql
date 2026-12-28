-- Shared schema for the list view, deal score, saved views, tags and follow-ups.
-- Feature migrations after this one (09 list/views, 10 team, 11 search) add their own RPCs and policies on top.

-- Deal score (0-100) weights and ranges, all editable in Settings. Computed in the app (hq/lib/score.ts):
--   net   : left after running costs per week, scaled between score_net_lo and score_net_hi
--   crane : full marks when no crane is needed
--   ipa   : full marks outside an Investment Priority Area (lower council contribution)
--   size  : site m2 scaled between score_size_lo and score_size_hi
--   rent  : rent confidence = bonds behind the median / score_bonds_full (capped at 1)
alter table public.settings
  add column if not exists score_w_net numeric not null default 50,
  add column if not exists score_w_crane numeric not null default 10,
  add column if not exists score_w_ipa numeric not null default 10,
  add column if not exists score_w_size numeric not null default 10,
  add column if not exists score_w_rent numeric not null default 20,
  add column if not exists score_net_lo numeric not null default 0,
  add column if not exists score_net_hi numeric not null default 250,
  add column if not exists score_size_lo numeric not null default 450,
  add column if not exists score_size_hi numeric not null default 1200,
  add column if not exists score_bonds_full numeric not null default 100;

-- free tags on sites ("dog", "elderly owner", "landlord pack left")
alter table public.sites add column if not exists tags text[] not null default '{}';
create index if not exists sites_tags_idx on public.sites using gin (tags);

-- saved views: filter + sort + columns + map/list, personal or shared with the team
create table if not exists public.saved_views (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  name text not null check (length(trim(name)) > 0),
  shared boolean not null default false,
  state jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.saved_views enable row level security;
create policy saved_views_read on public.saved_views for select to authenticated
  using ((select is_active_user()) and (owner = (select auth.uid()) or shared));
create policy saved_views_insert on public.saved_views for insert to authenticated
  with check ((select is_active_user()) and owner = (select auth.uid()) and (not shared or (select is_admin())));
create policy saved_views_update on public.saved_views for update to authenticated
  using (owner = (select auth.uid()) or (select is_admin()))
  with check (owner = (select auth.uid()) or (select is_admin()));
create policy saved_views_delete on public.saved_views for delete to authenticated
  using (owner = (select auth.uid()) or (select is_admin()));
grant select, insert, update, delete on public.saved_views to authenticated;

-- follow-ups: a task with a due time on a site or a lead, assigned to a closer
create table if not exists public.follow_ups (
  id uuid primary key default gen_random_uuid(),
  site_id text references public.sites (site_id),
  lead_id uuid references public.leads (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  due_at timestamptz not null,
  assigned_to uuid not null references public.profiles (id),
  created_by uuid references public.profiles (id) default auth.uid(),
  done_at timestamptz,
  created_at timestamptz not null default now(),
  check (site_id is not null or lead_id is not null)
);
create index if not exists follow_ups_assigned_idx on public.follow_ups (assigned_to, done_at, due_at);
create index if not exists follow_ups_site_idx on public.follow_ups (site_id);
alter table public.follow_ups enable row level security;
create policy follow_ups_read on public.follow_ups for select to authenticated
  using ((select is_admin()) or (select is_active_user()) and assigned_to = (select auth.uid()));
-- closers may create follow-ups for themselves on sites/leads they can access; admins for anyone
create policy follow_ups_insert on public.follow_ups for insert to authenticated
  with check ((select is_admin()) or (select is_active_user()) and assigned_to = (select auth.uid())
              and (site_id is null or can_access_site(site_id))
              and (lead_id is null or exists (select 1 from leads l where l.id = lead_id and l.assigned_closer = (select auth.uid()))));
create policy follow_ups_update on public.follow_ups for update to authenticated
  using ((select is_admin()) or (select is_active_user()) and assigned_to = (select auth.uid()))
  with check ((select is_admin()) or assigned_to = (select auth.uid()));
create policy follow_ups_delete on public.follow_ups for delete to authenticated using ((select is_admin()));
grant select, insert, update, delete on public.follow_ups to authenticated;

-- map payload gains 21 bonds_3bed, 22 bonds_2bed, 23 tags
create or replace function public.map_points() returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(
    s.site_id, round(s.lat::numeric, 6), round(s.lon::numeric, 6), case when s.tier = 'tier1' then 1 else 2 end,
    s.status, s.territory_id, s.assigned_closer, s.area, s.suburb, s.fits_3bed, coalesce(s.crane_needed_3bed, false),
    coalesce(s.crane_needed_2bed, false), s.has_lead, s.do_not_knock,
    case when s.last_activity_at is null then null else floor(extract(epoch from s.last_activity_at)) end,
    round(s.site_m2), s.rent_3bed_median, s.rent_2bed_median, s.fits_2bed, coalesce(s.ipa, false),
    s.watercare_services, s.bonds_3bed, s.bonds_2bed, s.tags)), '[]'::jsonb)
  from sites s
$$;
