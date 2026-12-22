-- RPCs. security invoker unless noted, so RLS decides what each caller sees.

-- all-in cost from the live settings (unit price + site costs, + crane when the placement needs one)
create or replace function public.all_in_cost(product text, crane boolean) returns numeric
language sql stable security definer set search_path = public as $$
  select case when product = '3bed' then s.price_3bed + s.site_costs_3bed else s.price_2bed + s.site_costs_2bed end
         + case when coalesce(crane, false) then s.crane_cost else 0 end
  from settings s where s.id = 1
$$;

-- Compact map payload: one array per site, so ~44k points stay a few MB.
-- [site_id, lat, lon, tier(1|2), status, territory_id, assigned_closer, area, suburb, fits_3bed, crane_3bed,
--  crane_2bed, has_lead, do_not_knock, last_activity_epoch, site_m2, rent3_median, rent2_median, fits_2bed]
create or replace function public.map_points() returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(
    s.site_id, round(s.lat::numeric, 6), round(s.lon::numeric, 6), case when s.tier = 'tier1' then 1 else 2 end,
    s.status, s.territory_id, s.assigned_closer, s.area, s.suburb, s.fits_3bed, coalesce(s.crane_needed_3bed, false),
    coalesce(s.crane_needed_2bed, false), s.has_lead, s.do_not_knock,
    case when s.last_activity_at is null then null else floor(extract(epoch from s.last_activity_at)) end,
    round(s.site_m2), s.rent_3bed_median, s.rent_2bed_median, s.fits_2bed)), '[]'::jsonb)
  from sites s
$$;

create or replace function public.search_sites(q text) returns table (site_id text, address text, suburb text, lat double precision, lon double precision)
language sql stable set search_path = public as $$
  select s.site_id, s.address, s.suburb, s.lat, s.lon from sites s
  where s.address ilike '%' || q || '%' or s.suburb ilike q || '%' or s.site_id = q
  order by (s.suburb ilike q || '%') desc, s.address limit 20
$$;

-- admin bulk edit (lasso / current filter); only campaign fields can change
create or replace function public.bulk_update_sites(ids text[], patch jsonb) returns int
language plpgsql set search_path = public as $$
declare n int;
begin
  if not is_admin() then raise exception 'admin only'; end if;
  update sites set
    territory_id = case when patch ? 'territory_id' then (patch ->> 'territory_id')::uuid else territory_id end,
    assigned_closer = case when patch ? 'assigned_closer' then (patch ->> 'assigned_closer')::uuid else assigned_closer end,
    status = case when patch ? 'status' then patch ->> 'status' else status end,
    do_not_knock = case when patch ? 'do_not_knock' then (patch ->> 'do_not_knock')::boolean else do_not_knock end
  where site_id = any (ids);
  get diagnostics n = row_count;
  return n;
end $$;

-- per-territory progress
create or replace function public.territory_progress(p_campaign uuid default null)
returns table (territory_id uuid, name text, closer_id uuid, colour text, sites bigint, flyered bigint, knocked bigint,
               leads bigint, visits bigint, signed bigint)
language sql stable set search_path = public as $$
  with t as (select * from territories where p_campaign is null or campaign_id = p_campaign),
  act as (
    select s.territory_id, a.site_id,
           bool_or(a.type = 'flyer_delivered') as flyered,
           bool_or(a.type not in ('flyer_delivered', 'admin_note')) as knocked
    from activities a join sites s using (site_id) where s.territory_id in (select id from t)
    group by 1, 2)
  select t.id, t.name, t.closer_id, t.colour,
    (select count(*) from sites s where s.territory_id = t.id),
    (select count(*) from act where act.territory_id = t.id and flyered),
    (select count(*) from act where act.territory_id = t.id and knocked),
    (select count(*) from leads l join sites s using (site_id) where s.territory_id = t.id),
    (select count(*) from visits v join leads l on l.id = v.lead_id join sites s using (site_id) where s.territory_id = t.id),
    (select count(*) from deals d join sites s using (site_id) where s.territory_id = t.id and d.stage <> 'cancelled')
  from t order by t.name
$$;

-- dashboard: one call, everything the page shows
create or replace function public.dashboard(p_campaign uuid default null, p_since timestamptz default null)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  since timestamptz;
  od int;
  res jsonb;
  sids text[];
  cids uuid[];
begin
  if not is_admin() then raise exception 'admin only'; end if;
  select overdue_hours into od from settings where id = 1;
  since := coalesce(p_since, (select start_date::timestamptz from campaigns where id = p_campaign), '-infinity');
  if p_campaign is null then
    sids := array(select site_id from sites where territory_id is not null or assigned_closer is not null
                  or last_activity_at is not null or has_lead);
    cids := array(select id from profiles where role = 'closer');
  else
    sids := array(select s.site_id from sites s join territories t on t.id = s.territory_id where t.campaign_id = p_campaign);
    cids := array(select distinct closer_id from territories where campaign_id = p_campaign and closer_id is not null);
  end if;

  with a as (select * from activities where created_at >= since and site_id in (select unnest(sids))),
  l as (select * from leads where created_at >= since
        and (site_id in (select unnest(sids)) or (p_campaign is null and site_id is null)
             or assigned_closer in (select unnest(cids)))),
  v as (select v.* from visits v join leads ll on ll.id = v.lead_id where v.created_at >= since
        and (ll.site_id in (select unnest(sids)) or v.closer_id in (select unnest(cids)))),
  d as (select * from deals where site_id in (select unnest(sids)) or closer_id in (select unnest(cids))
        or (p_campaign is null)),
  door as (select * from a where type not in ('flyer_delivered', 'admin_note'))
  select jsonb_build_object(
    'since', since,
    'totals', jsonb_build_object(
      'flyers', (select count(*) from a where type = 'flyer_delivered'),
      'knocked', (select count(*) from door),
      'leads', (select count(*) from l),
      'leads_by_source', (select coalesce(jsonb_object_agg(source, n), '{}') from (select source, count(*) n from l group by 1) x),
      'visits', (select count(*) from v),
      'signed', (select count(*) from d where signed_at >= since and stage <> 'cancelled'),
      'in_finance', (select count(*) from d where stage in ('in_finance', 'approved')),
      'funded', (select count(*) from d where funded_at >= since),
      'fees_to_come', (select coalesce(sum(our_fee), 0) from d where stage <> 'cancelled' and not fee_paid),
      'fees_received', (select coalesce(sum(our_fee), 0) from d where fee_paid and fee_paid_at >= since)),
    'funnel', jsonb_build_array(
      jsonb_build_object('stage', 'Doors knocked', 'n', (select count(distinct site_id) from door)),
      jsonb_build_object('stage', 'Leads', 'n', (select count(*) from l)),
      jsonb_build_object('stage', 'Visits booked', 'n', (select count(*) from v)),
      jsonb_build_object('stage', 'Signed', 'n', (select count(*) from d where signed_at >= since and stage <> 'cancelled')),
      jsonb_build_object('stage', 'In finance', 'n', (select count(*) from d where stage in ('in_finance', 'approved', 'funded') and coalesce(in_finance_at, approved_at, funded_at) >= since)),
      jsonb_build_object('stage', 'Funded', 'n', (select count(*) from d where funded_at >= since))),
    'leaderboard', (select coalesce(jsonb_agg(r order by r.signed desc, r.leads desc, r.knocked desc), '[]') from (
      select p.id, p.name, p.active,
        (select count(*) from door where door.closer_id = p.id) knocked,
        (select count(*) from l where l.assigned_closer = p.id) leads,
        (select count(*) from v where v.closer_id = p.id) visits,
        (select count(*) from d where d.closer_id = p.id and d.signed_at >= since and d.stage <> 'cancelled') signed,
        (select count(*) from leads ol where ol.assigned_closer = p.id and ol.status = 'new' and ol.first_contact_at is null
           and coalesce(ol.assigned_at, ol.created_at) < now() - make_interval(hours => od)) overdue,
        (select max(created_at) from activities aa where aa.closer_id = p.id) last_seen
      from profiles p where p.id = any (cids)) r),
    'overdue', (select coalesce(jsonb_agg(o order by o.created_at), '[]') from (
      select ol.id, ol.name, ol.phone, ol.source, ol.created_at, ol.assigned_at, ol.assigned_closer, ol.site_id, s.address, s.suburb
      from leads ol left join sites s using (site_id)
      where ol.status = 'new' and ol.first_contact_at is null and coalesce(ol.assigned_at, ol.created_at) < now() - make_interval(hours => od)
        and (p_campaign is null or ol.site_id in (select unnest(sids)) or ol.assigned_closer in (select unnest(cids)))
      limit 200) o),
    'feed', (select coalesce(jsonb_agg(f order by f.created_at desc), '[]') from (
      select aa.id, aa.type, aa.note, aa.created_at, aa.site_id, aa.closer_id, s.address, s.suburb, p.name as closer
      from activities aa join sites s using (site_id) left join profiles p on p.id = aa.closer_id
      where aa.site_id in (select unnest(sids))
      order by aa.created_at desc limit 40) f)
  ) into res;
  return res;
end $$;

-- commission owed per closer
create or replace function public.commissions() returns table (closer_id uuid, name text, deals bigint, earned numeric, paid numeric, owed numeric)
language sql stable set search_path = public as $$
  select p.id, p.name, count(d.id),
    coalesce(sum(d.closer_commission) filter (where d.stage <> 'cancelled'), 0),
    coalesce(sum(d.closer_commission) filter (where d.commission_paid), 0),
    coalesce(sum(d.closer_commission) filter (where d.stage <> 'cancelled' and not d.commission_paid), 0)
  from profiles p left join deals d on d.closer_id = p.id
  where p.role = 'closer' or d.id is not null
  group by p.id, p.name order by 6 desc, 2
$$;

-- public offer page ---------------------------------------------------------------------------------
-- Display fields only; no closer, status, notes or other leads.
create or replace function public.public_site(sid text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'site_id', s.site_id, 'address', s.address, 'suburb', s.suburb, 'site_m2', s.site_m2, 'sa2', s.sa2,
    'fits_3bed', s.fits_3bed, 'fits_2bed', s.fits_2bed,
    'crane_needed_3bed', s.crane_needed_3bed, 'crane_needed_2bed', s.crane_needed_2bed,
    'rent_3bed_median', s.rent_3bed_median, 'rent_2bed_median', s.rent_2bed_median,
    'rent_3bed_source', s.rent_3bed_source, 'rent_2bed_source', s.rent_2bed_source,
    'plan', (select plan from site_plans p where p.site_id = s.site_id),
    'settings', (select jsonb_build_object('rate', rate, 'term_years', term_years, 'crane_cost', crane_cost,
        'price_3bed', price_3bed, 'site_costs_3bed', site_costs_3bed, 'price_2bed', price_2bed,
        'site_costs_2bed', site_costs_2bed, 'contact_phone', contact_phone, 'website', website)
      from settings where id = 1))
  from sites s where s.site_id = sid
$$;

create or replace function public.public_submit_lead(sid text, p_name text, p_phone text, p_best_time text default null,
                                                     p_email text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s sites%rowtype;
  closer uuid;
  lid uuid;
begin
  p_name := left(trim(coalesce(p_name, '')), 120);
  p_phone := left(trim(coalesce(p_phone, '')), 40);
  if p_name = '' or length(regexp_replace(p_phone, '\D', '', 'g')) < 7 then
    raise exception 'name and a phone number are required';
  end if;
  select * into s from sites where site_id = sid;
  if not found then raise exception 'unknown site'; end if;
  -- one lead per site per phone a day, at most 3 QR leads a site a day
  if exists (select 1 from leads where site_id = sid and source = 'qr'
             and regexp_replace(phone, '\D', '', 'g') = regexp_replace(p_phone, '\D', '', 'g')
             and created_at > now() - interval '1 day') then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if (select count(*) from leads where site_id = sid and source = 'qr' and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many requests for this address today';
  end if;
  closer := coalesce((select t.closer_id from territories t where t.id = s.territory_id), s.assigned_closer);
  insert into leads (site_id, source, name, phone, email, best_time, assigned_closer)
  values (sid, 'qr', p_name, p_phone, nullif(left(trim(coalesce(p_email, '')), 200), ''),
          nullif(left(trim(coalesce(p_best_time, '')), 120), ''), closer)
  returning id into lid;
  insert into activities (site_id, closer_id, type, note)
  values (sid, null, 'lead', 'QR offer page: ' || p_name || coalesce(', best time ' || nullif(trim(p_best_time), ''), ''));
  return jsonb_build_object('ok', true, 'lead_id', lid);
end $$;

revoke execute on function public.public_site(text) from public;
revoke execute on function public.public_submit_lead(text, text, text, text, text) from public;
grant execute on function public.public_site(text) to anon, authenticated;
grant execute on function public.public_submit_lead(text, text, text, text, text) to anon, authenticated;
revoke execute on function public.bulk_update_sites(text[], jsonb) from anon;
revoke execute on function public.dashboard(uuid, timestamptz) from anon;
revoke execute on function public.map_points() from anon;
revoke execute on function public.search_sites(text) from anon;
revoke execute on function public.territory_progress(uuid) from anon;
revoke execute on function public.commissions() from anon;

-- realtime: map + dashboard update as activities and leads arrive
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.activities, public.leads;
  end if;
end $$;

-- storage: private bucket for generated downloads (written by the server with the service role)
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public) values ('downloads', 'downloads', false) on conflict do nothing;
    create policy "admins read downloads" on storage.objects for select to authenticated
      using (bucket_id = 'downloads' and public.is_admin());
  end if;
end $$;

-- full rows for a set of ids (POST body, so thousands of ids are fine); RLS applies
create or replace function public.sites_by_ids(ids text[]) returns setof public.sites
language sql stable set search_path = public as $$
  select * from sites where site_id = any (ids) order by site_id
$$;
revoke execute on function public.sites_by_ids(text[]) from anon;
