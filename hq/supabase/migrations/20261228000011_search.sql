-- Search (SEARCH task): global search box, street/suburb groups, lead matching, the full scanned set
-- ("not on the list" lookup + admin override), recent searches.
--
-- Matching: every address is reduced to a search key by public.hq_norm_address() (lower case, punctuation -> space
-- so "2/14", "2-14" and "Unit 2 14" all read "2 14", trailing "Auckland 0600" dropped, St/Ave/Rd/... expanded) and
-- matched with pg_trgm: a prefix / substring LIKE or a word similarity, so typos still match. The keys live in
-- expression indexes (GIN, gin_trgm_ops) rather than stored columns: a stored generated column on sites would read
-- as NULL in guard_site()'s BEFORE UPDATE trigger and block closers' status updates. TS twin: hq/lib/address.ts.
--
-- Run as one query (the test harness and the Supabase SQL editor both do): `alter type ... add value` is fine in
-- the same transaction as long as nothing here *uses* the new value at parse time, so 'override' only appears in
-- plpgsql bodies and as text comparisons.

-- pg_trgm (Supabase keeps extensions in the "extensions" schema; functions below search public, extensions) ----
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;

-- normalisers (immutable: used in indexes) --------------------------------------------------------------
create or replace function public.hq_norm_address(a text) returns text
language sql immutable parallel safe as $$
  with w as (
    select x.w, x.i, lead(x.w) over (order by x.i) as nxt
    from unnest(string_to_array(
      regexp_replace(regexp_replace(
        btrim(regexp_replace(translate(lower(coalesce(a, '')), 'āēīōū', 'aeiou'), '[^a-z0-9]+', ' ', 'g')),
        ' auckland( [0-9]{4})?$', ''), ' [0-9]{4}$', ''), ' ')) with ordinality as x(w, i)
    where x.w <> '')
  select coalesce(string_agg(case w.w
      when 'st' then 'street' when 'str' then 'street' when 'rd' then 'road' when 'ave' then 'avenue'
      when 'av' then 'avenue' when 'avn' then 'avenue' when 'dr' then 'drive' when 'drv' then 'drive'
      when 'pl' then 'place' when 'cres' then 'crescent' when 'cr' then 'crescent' when 'crs' then 'crescent'
      when 'cresc' then 'crescent' when 'tce' then 'terrace' when 'terr' then 'terrace' when 'cl' then 'close'
      when 'hwy' then 'highway' when 'pde' then 'parade' when 'ln' then 'lane' when 'ct' then 'court'
      when 'crt' then 'court' when 'gr' then 'grove' when 'gv' then 'grove' when 'grv' then 'grove'
      when 'mt' then 'mount' when 'sq' then 'square' when 'blvd' then 'boulevard' when 'esp' then 'esplanade'
      when 'hts' then 'heights' when 'wy' then 'way' when 'cir' then 'circle' when 'gdns' then 'gardens'
      when 'prom' then 'promenade' when 'pt' then 'point' when 'nth' then 'north' when 'sth' then 'south'
      when 'ext' then 'extension' when 'upr' then 'upper' when 'lwr' then 'lower' when 'pkwy' then 'parkway'
      when 'qy' then 'quay' when 'rse' then 'rise' when 'trk' then 'track' when 'wk' then 'walk' when 'lp' then 'loop'
      else w.w end, ' ' order by w.i), '')
  from w
  where not (w.w in ('unit', 'flat', 'apt', 'apartment') and coalesce(w.nxt, '') ~ '[0-9]')
$$;

-- "2/14 Gardner Avenue New Lynn Auckland 0600", "New Lynn" -> "Gardner Avenue" (rules: hq/lib/address.ts streetOf)
create or replace function public.hq_street_of(a text, suburb text default null) returns text
language plpgsql immutable parallel safe as $$
declare
  s text := btrim(regexp_replace(coalesce(a, ''), '\s+', ' ', 'g'));
  short text;
  w text[];
  i int := 1;
  n int;
  t text;
  types text[] := array['street', 'road', 'avenue', 'drive', 'place', 'crescent', 'terrace', 'close', 'highway', 'parade',
    'lane', 'court', 'grove', 'way', 'rise', 'glade', 'mews', 'square', 'esplanade', 'boulevard', 'track', 'walk', 'quay',
    'loop', 'circle', 'common', 'promenade', 'row', 'parkway', 'causeway', 'link', 'motorway'];
  abbr jsonb := '{"st":"street","str":"street","rd":"road","ave":"avenue","av":"avenue","avn":"avenue","dr":"drive",
    "drv":"drive","pl":"place","cres":"crescent","cr":"crescent","crs":"crescent","cresc":"crescent","tce":"terrace",
    "terr":"terrace","cl":"close","hwy":"highway","pde":"parade","ln":"lane","ct":"court","crt":"court","gr":"grove",
    "gv":"grove","grv":"grove","sq":"square","blvd":"boulevard","esp":"esplanade","wy":"way","cir":"circle",
    "prom":"promenade","pkwy":"parkway","qy":"quay","rse":"rise","trk":"track","wk":"walk","lp":"loop"}';
  whole boolean := false;
begin
  s := btrim(regexp_replace(regexp_replace(s, ',?\s*auckland(\s+[0-9]{4})?$', '', 'i'), ',?\s+[0-9]{4}$', ''));
  if coalesce(suburb, '') <> '' then
    short := btrim(regexp_replace(s, ',?\s+' || regexp_replace(suburb, '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '$', '', 'i'));
    if short <> '' and short <> s then s := short; whole := true; end if;
  end if;
  if not whole and position(',' in s) > 0 then s := btrim(split_part(s, ',', 1)); whole := true; end if;
  w := string_to_array(s, ' ');
  n := coalesce(array_length(w, 1), 0);
  if n = 0 then return ''; end if;
  -- drop the house / unit number ("2/14", "3-7", "103G", "Unit 2 14"), keeping at least one word
  while i < n loop
    t := regexp_replace(lower(w[i]), '[,.]$', '');
    if t ~ '[0-9]' or (t in ('unit', 'flat', 'apt', 'apartment') and w[i + 1] ~ '[0-9]') then i := i + 1; else exit; end if;
  end loop;
  w := w[i:n];
  n := array_length(w, 1);
  if whole then
    t := regexp_replace(lower(w[n]), '\.$', '');
    if abbr ? t then w[n] := initcap(abbr ->> t); else w[n] := regexp_replace(w[n], '\.$', ''); end if;
    return array_to_string(w, ' ');
  end if;
  for j in 2 .. n loop
    t := regexp_replace(lower(w[j]), '\.$', '');
    if t = any (types) or (abbr ? t and (abbr ->> t) = any (types)) then
      if abbr ? t then w[j] := initcap(abbr ->> t); else w[j] := regexp_replace(w[j], '\.$', ''); end if;
      if j + 1 = n and lower(w[n]) in ('north', 'south', 'east', 'west', 'extension', 'upper', 'lower') then
        return array_to_string(w[1:n], ' ');
      end if;
      return array_to_string(w[1:j], ' ');
    end if;
  end loop;
  return array_to_string(w, ' ');
end $$;

-- NZ phone digits: "+64 21 123 4567" -> "0211234567" (hq/lib/address.ts normalisePhone)
create or replace function public.hq_norm_phone(p text) returns text
language sql immutable parallel safe as $$
  select case when d like '0064%' then '0' || substr(d, 5)
              when d like '64%' and length(d) >= 9 then '0' || substr(d, 3)
              else d end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

-- deal score + left after running costs, in SQL, for ordering street / suburb groups by deal score.
-- A line-for-line port of hq/lib/finance.ts siteNumbers() and hq/lib/score.ts dealScore(); the app still computes
-- what it shows from the returned site fields, and tests/db/search.test.ts checks the two agree.
create or replace function public.hq_lerp01(x double precision, lo double precision, hi double precision) returns double precision
language sql immutable parallel safe as $$
  select case when hi <= lo then (case when x >= hi then 1 else 0 end)::double precision
              else least(1, greatest(0, (x - lo) / (hi - lo))) end
$$;

create or replace function public.hq_site_score(s public.sites, st public.settings)
returns table (best text, net double precision, surplus double precision, score int)
language sql stable parallel safe as $$
  with v as (
    select x.ord, x.prod, x.fits, x.crane, x.bonds,
      case when x.median is null then null else x.median::float8 * coalesce(st.rent_factor_pct, 100)::float8 / 100 end as rent,
      x.price::float8 + x.site_costs::float8 + case when x.crane then st.crane_cost::float8 else 0 end
        + coalesce(st.pim_fee, 0)::float8
        + round((coalesce(case when coalesce(s.ipa, false) then st.dc_per_hue_ipa else st.dc_per_hue_normal end, 0)::float8
                 * coalesce(case when x.small then st.hue_factor_small else st.hue_factor_large end, 0)::float8 * 100)::numeric)::float8 / 100
        + round((coalesce(case when x.small then st.igc_small else st.igc_large end, 0)::float8
                 * case when s.watercare_services in ('water', 'wastewater') then coalesce(st.igc_single_service_share, 0.5)::float8 else 1 end
                 * 100)::numeric)::float8 / 100 as total
    from (values
      (1, '3bed', coalesce(s.fits_3bed, false), coalesce(s.crane_needed_3bed, false), s.rent_3bed_median, s.bonds_3bed,
       st.price_3bed, st.site_costs_3bed, st.gfa_3bed is null or st.small_unit_max_m2 is null or st.gfa_3bed <= st.small_unit_max_m2),
      (2, '2bed', coalesce(s.fits_2bed, false), coalesce(s.crane_needed_2bed, false), s.rent_2bed_median, s.bonds_2bed,
       st.price_2bed, st.site_costs_2bed, st.gfa_2bed is null or st.small_unit_max_m2 is null or st.gfa_2bed <= st.small_unit_max_m2)
    ) x(ord, prod, fits, crane, median, bonds, price, site_costs, small)
  ), r as (
    select v.*, st.rate::float8 / 100 / 52 as wr, st.term_years::float8 * 52 as n from v
  ), p as (
    select r.*,
      r.rent - case when r.wr = 0 then r.total / r.n else r.total * r.wr / (1 - power(1 + r.wr, -r.n)) end as surplus,
      coalesce(st.run_rates_week, 0)::float8 + coalesce(st.run_insurance_week, 0)::float8 + coalesce(st.run_maintenance_week, 0)::float8
        + r.rent * coalesce(st.letting_fee_pct, 0)::float8 / 100 + r.rent * coalesce(st.vacancy_weeks, 0)::float8 / 52 as running
    from r
  ), b as (
    select p.* from p where p.fits and p.surplus is not null
    order by p.surplus - p.running desc, p.surplus desc, p.ord limit 1
  ), w as (
    select coalesce(st.score_w_net, 50)::float8 as wn, coalesce(st.score_w_crane, 10)::float8 as wc,
           coalesce(st.score_w_ipa, 10)::float8 as wi, coalesce(st.score_w_size, 10)::float8 as ws,
           coalesce(st.score_w_rent, 20)::float8 as wrt
  )
  select b.prod, b.surplus - b.running, b.surplus,
    case when b.prod is null or w.wn + w.wc + w.wi + w.ws + w.wrt <= 0 then 0 else round((100 * (
        w.wn * public.hq_lerp01(b.surplus - b.running, coalesce(st.score_net_lo, 0), coalesce(st.score_net_hi, 250))
      + w.wc * case when b.crane then 0 else 1 end
      + w.wi * case when coalesce(s.ipa, false) then 0 else 1 end
      + w.ws * public.hq_lerp01(coalesce(s.site_m2, 0)::float8, coalesce(st.score_size_lo, 450), coalesce(st.score_size_hi, 1200))
      + w.wrt * least(1, coalesce(b.bonds, 0)::float8 / greatest(1, coalesce(st.score_bonds_full, 100)::float8))
      ) / (w.wn + w.wc + w.wi + w.ws + w.wrt))::numeric)::int end
  from w left join b on true
$$;

-- search columns on sites, kept up to date by a trigger, with trigram indexes -----------------------------
--   search_key  = hq_norm_address(address)
--   street_name = hq_street_of(address, suburb)   ("Gardner Avenue"; the list view's street filter uses the same rule)
--   street_key  = hq_norm_address(street_name)
-- Maintained (not generated) columns: a generated column reads as NULL inside guard_site()'s BEFORE UPDATE
-- trigger, which compares the whole row, and would block closers' status updates.
alter table public.sites
  add column if not exists search_key text,
  add column if not exists street_name text,
  add column if not exists street_key text;

create or replace function public.sites_search_keys() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.address is distinct from old.address or new.suburb is distinct from old.suburb
     or new.search_key is null then
    new.search_key := hq_norm_address(new.address);
    new.street_name := hq_street_of(new.address, new.suburb);
    new.street_key := hq_norm_address(new.street_name);
  end if;
  return new;
end $$;
drop trigger if exists sites_search_keys on public.sites;
create trigger sites_search_keys before insert or update on public.sites
  for each row execute function public.sites_search_keys();

-- backfill (a no-op on re-run)
do $$ begin
  perform set_config('hq.internal', 'on', true);
  update public.sites set search_key = hq_norm_address(address), street_name = hq_street_of(address, suburb),
    street_key = hq_norm_address(hq_street_of(address, suburb))
  where search_key is null;
  perform set_config('hq.internal', 'off', true);
end $$;

do $$
declare ops text := (select format('%I.gin_trgm_ops', n.nspname) from pg_extension e join pg_namespace n on n.oid = e.extnamespace
                     where e.extname = 'pg_trgm');
begin
  execute format('create index if not exists sites_search_key_trgm on public.sites using gin (search_key %s)', ops);
  execute format('create index if not exists sites_street_key_trgm on public.sites using gin (street_key %s)', ops);
  execute format('create index if not exists leads_name_trgm on public.leads using gin (lower(name) %s)', ops);
end $$;
create index if not exists sites_suburb_lower_idx on public.sites (lower(suburb));
-- "starts with" (btree range scans beat the trigram index for a prefix that is common, e.g. "road")
create index if not exists sites_search_key_prefix on public.sites (search_key text_pattern_ops);
create index if not exists sites_street_key_prefix on public.sites (street_key text_pattern_ops);

-- the full scanned set (~441k parcels), for "not on the list" ---------------------------------------------
-- One row per parcel the scanner looked at, any verdict. Lean on purpose (free tier is 500 MB, ~145 MB for this
-- table with its indexes): only what search shows and what an override copies into sites. Repeated text (area,
-- zone, title type, SA2, rent source) is stored once in scanned_texts. No scanner "reasons" text: the reason codes
-- are put into plain words by hq/lib/scanReasons.ts. Loaded by scripts/import-scanned.ts.
create table if not exists public.scanned_texts (
  id smallint primary key,
  text text not null unique
);
create table if not exists public.scanned_sites (
  site_id text primary key,
  address text not null,
  suburb text,
  area_id smallint references public.scanned_texts (id),
  status text not null check (status in ('pass', 'likely', 'review', 'fail')),
  tier text check (tier in ('tier1', 'tier2')),
  lead_type text,
  reason_codes text,
  zone_id smallint references public.scanned_texts (id),
  title_id smallint references public.scanned_texts (id),
  sa2_id smallint references public.scanned_texts (id),
  site_m2 real,
  fits_3bed boolean, footprint_3bed text, crane_needed_3bed boolean,
  fits_2bed boolean, footprint_2bed text, crane_needed_2bed boolean,
  rent_3bed_lq real, rent_3bed_median real, rent_3bed_uq real, bonds_3bed real, rent_3bed_src smallint references public.scanned_texts (id),
  rent_2bed_lq real, rent_2bed_median real, rent_2bed_uq real, bonds_2bed real, rent_2bed_src smallint references public.scanned_texts (id),
  lat double precision, lon double precision
);
do $$
declare ops text := (select format('%I.gin_trgm_ops', n.nspname) from pg_extension e join pg_namespace n on n.oid = e.extnamespace
                     where e.extname = 'pg_trgm');
begin
  execute format('create index if not exists scanned_search_key_trgm on public.scanned_sites using gin (public.hq_norm_address(address) %s)', ops);
end $$;
alter table public.scanned_sites enable row level security;
alter table public.scanned_texts enable row level security;
drop policy if exists scanned_read on public.scanned_sites;
create policy scanned_read on public.scanned_sites for select to authenticated using ((select is_active_user()));
drop policy if exists scanned_admin on public.scanned_sites;
create policy scanned_admin on public.scanned_sites for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));
drop policy if exists scanned_texts_read on public.scanned_texts;
create policy scanned_texts_read on public.scanned_texts for select to authenticated using ((select is_active_user()));
drop policy if exists scanned_texts_admin on public.scanned_texts;
create policy scanned_texts_admin on public.scanned_texts for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));
revoke all on public.scanned_sites, public.scanned_texts from anon;
grant select, insert, update, delete on public.scanned_sites, public.scanned_texts to authenticated;

-- recent searches: last 10 per user, server-side so they follow the user across devices ------------------
create table if not exists public.search_recent (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  q text not null check (length(btrim(q)) between 1 and 200),
  label text,
  href text check (href is null or href ~ '^/[A-Za-z0-9/_?=&%.,:#+-]*$'),
  created_at timestamptz not null default now(),
  primary key (user_id, q)
);
alter table public.search_recent enable row level security;
drop policy if exists search_recent_own on public.search_recent;
create policy search_recent_own on public.search_recent for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and (select is_active_user()));
revoke all on public.search_recent from anon;
grant select, insert, update, delete on public.search_recent to authenticated;

create or replace function public.search_remember(p_q text, p_label text default null, p_href text default null) returns void
language plpgsql set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  p_q := left(btrim(coalesce(p_q, '')), 200);
  if p_q = '' then return; end if;
  insert into search_recent (user_id, q, label, href) values (auth.uid(), p_q, left(p_label, 300), p_href)
  on conflict (user_id, q) do update set label = excluded.label, href = excluded.href, created_at = now();
  delete from search_recent where user_id = auth.uid()
    and q not in (select q from search_recent where user_id = auth.uid() order by created_at desc limit 10);
end $$;

-- override: an admin puts a review / fail site on the list ------------------------------------------------
alter type public.activity_type add value if not exists 'override';

-- only an admin (through override_scanned_site) can log an override
create or replace function public.activities_override_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.type::text = 'override' and auth.uid() is not null and not is_admin() then
    raise exception 'only an admin can override a site';
  end if;
  return new;
end $$;
drop trigger if exists activities_override_guard on public.activities;
create trigger activities_override_guard before insert on public.activities
  for each row execute function public.activities_override_guard();

-- an override is a note, not a door outcome: keep it out of on_activity() (which sets the site's status from the
-- activity type). Recreated with a WHEN clause rather than editing on_activity(), so other migrations can change it.
drop trigger if exists on_activity on public.activities;
create trigger on_activity after insert on public.activities
  for each row when (new.type::text <> 'override') execute function public.on_activity();

-- copies the scanned row into sites (tier chosen by the admin), logs the override with the admin's note.
-- p_fits_*: which homes the admin says fit (default: the scanner's placement); at least one must.
create or replace function public.override_scanned_site(p_site_id text, p_tier text, p_note text,
  p_fits_3bed boolean default null, p_fits_2bed boolean default null) returns text
language plpgsql security definer set search_path = public as $$
declare
  x scanned_sites%rowtype;
  f3 boolean;
  f2 boolean;
  label text;
begin
  if not is_admin() then raise exception 'only an admin can override a site'; end if;
  p_note := btrim(coalesce(p_note, ''));
  if length(p_note) < 3 then raise exception 'a note is required: say why this site should be on the list'; end if;
  if p_tier not in ('tier1', 'tier2') then raise exception 'tier must be tier1 or tier2'; end if;
  select * into x from scanned_sites where site_id = p_site_id;
  if not found then raise exception 'site % is not in the scanned set', p_site_id; end if;
  if exists (select 1 from sites where site_id = p_site_id) then raise exception 'this site is already on the list'; end if;
  f3 := coalesce(p_fits_3bed, x.fits_3bed, false);
  f2 := coalesce(p_fits_2bed, x.fits_2bed, false);
  if not (f3 or f2) then raise exception 'tick at least one home that fits'; end if;
  insert into sites (site_id, area, address, suburb, rules_status, tier, lead_type, reason_codes, reasons, zone, title_type, site_m2,
    fits_3bed, footprint_3bed, crane_needed_3bed, tier1_3bed, fits_2bed, footprint_2bed, crane_needed_2bed, tier1_2bed,
    sa2, rent_3bed_lq, rent_3bed_median, rent_3bed_uq, bonds_3bed, rent_3bed_source,
    rent_2bed_lq, rent_2bed_median, rent_2bed_uq, bonds_2bed, rent_2bed_source,
    lat, lon, geomaps, satellite, last_activity_at)
  values (x.site_id, (select text from scanned_texts where id = x.area_id), x.address, x.suburb, x.status, p_tier, x.lead_type,
    x.reason_codes, 'Put on the list by an admin (override); scanner verdict: ' || x.status
      || coalesce(' (' || nullif(x.reason_codes, '') || ')', ''),
    (select text from scanned_texts where id = x.zone_id), (select text from scanned_texts where id = x.title_id), x.site_m2,
    f3, x.footprint_3bed, x.crane_needed_3bed, p_tier = 'tier1' and f3,
    f2, x.footprint_2bed, x.crane_needed_2bed, p_tier = 'tier1' and f2,
    (select text from scanned_texts where id = x.sa2_id),
    x.rent_3bed_lq, x.rent_3bed_median, x.rent_3bed_uq, x.bonds_3bed, (select text from scanned_texts where id = x.rent_3bed_src),
    x.rent_2bed_lq, x.rent_2bed_median, x.rent_2bed_uq, x.bonds_2bed, (select text from scanned_texts where id = x.rent_2bed_src),
    x.lat, x.lon, 'https://geomapspublic.aucklandcouncil.govt.nz/viewer/index.html',
    case when x.lat is null then null
         else format('https://www.google.com/maps/@%s,%s,40m/data=!3m1!1e3', round(x.lat::numeric, 6), round(x.lon::numeric, 6)) end,
    now());
  label := case x.status when 'fail' then 'Fail' when 'pass' then 'Pass (not tiered)' else 'Review' end;
  insert into activities (site_id, closer_id, type, note)
  values (x.site_id, auth.uid(), 'override',
          format('Override to %s (scanner: %s%s; fits %s). %s', case p_tier when 'tier1' then 'Tier 1' else 'Tier 2' end, label,
                 coalesce(', ' || nullif(x.reason_codes, ''), ''),
                 array_to_string(array_remove(array[case when f3 then '3-bed' end, case when f2 then '2-bed' end], null), ' + '),
                 p_note));
  return x.site_id;
end $$;

-- the search RPC ------------------------------------------------------------------------------------------
-- One call per keystroke (debounced). Security definer, because Postgres won't use the trigram / prefix indexes under
-- Row Level Security (LIKE and the pg_trgm operators aren't leakproof, so RLS forces a full scan: ~1 s for a closer).
-- It applies the same rule as the sites_read policy instead: admins see every site; anyone else the sites assigned
-- to them or in their territories (tests/db/search.test.ts checks admin vs closer). Leads: admins all (unless
-- p_mine), everyone else only the leads assigned to them. Security invoker: RLS decides which sites / leads the caller sees.
-- Returns { sites, streets, suburbs, leads, scanned, ms }:
--   sites   : up to 8 best matches (prefix > word start > anywhere > typo similarity)
--   streets : up to 3 street groups (one per street + suburb) when the words (house number dropped) match a street
--   suburbs : up to 2 suburb groups
--     each group: n, t1, t2 and its top 5 sites by deal score (hq_site_score), with the fields the app needs to
--     recompute "left after running costs" from live Settings
--   leads   : up to 5 leads by name or phone (admins: all; everyone else: leads assigned to them)
--   scanned : only when no site matched: up to 5 parcels from the full scanned set, with the scanner's verdict
create or replace function public.search_hq(q text, p_mine boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, extensions
set pg_trgm.word_similarity_threshold = 0.6
set pg_trgm.similarity_threshold = 0.5
set plan_cache_mode = force_custom_plan
as $$
declare
  t0 timestamptz := clock_timestamp();
  raw text := left(btrim(coalesce(q, '')), 120);
  qn text := hq_norm_address(left(coalesce(q, ''), 120));
  qs text;
  qd text;
  ql text;
  st settings%rowtype;
  admin boolean := is_admin();
  me uuid := auth.uid();
  terr uuid[] := array(select my_territory_ids());
  ids text[];
  fuzzy boolean;
  r_sites jsonb := '[]';
  r_streets jsonb := '[]';
  r_suburbs jsonb := '[]';
  r_leads jsonb := '[]';
  r_scanned jsonb := '[]';
begin
  if me is null or not is_active_user() then raise exception 'sign in first'; end if;
  if length(qn) < 2 then
    return jsonb_build_object('sites', r_sites, 'streets', r_streets, 'suburbs', r_suburbs, 'leads', r_leads, 'scanned', r_scanned, 'ms', 0);
  end if;
  select * into st from settings where id = 1;
  -- the words without a leading house / unit number ("30 gardner avenue" -> "gardner avenue")
  qs := btrim(regexp_replace(qn, '^([^ ]*[0-9][^ ]* )+', ''));
  if qs ~ '^[^ ]*[0-9]' then qs := ''; end if;

  -- sites: address starts with the text, then a word starts with it, then (only if still short of 8) typo matches
  ids := array(select s.site_id from sites s where s.search_key like qn || '%' and (admin or s.assigned_closer = me or s.territory_id = any (terr)) order by s.search_key limit 8);
  if cardinality(ids) < 8 then
    ids := ids || array(select s.site_id from sites s where s.search_key like '% ' || qn || '%' and s.site_id <> all (ids) and (admin or s.assigned_closer = me or s.territory_id = any (terr))
                        order by s.tier, s.search_key limit 8 - cardinality(ids));
  end if;
  if cardinality(ids) < 8 and length(qn) >= 3 then
    ids := ids || array(select s.site_id from sites s where qn <% s.search_key and s.site_id <> all (ids) and (admin or s.assigned_closer = me or s.territory_id = any (terr))
                        order by word_similarity(qn, s.search_key) desc, s.tier, s.search_key limit 8 - cardinality(ids));
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('site_id', s.site_id, 'address', s.address, 'suburb', s.suburb, 'tier', s.tier,
      'status', s.status, 'lat', s.lat, 'lon', s.lon, 'closer', p.name) order by u.ord), '[]') into r_sites
  from unnest(ids) with ordinality u(id, ord)
  join sites s on s.site_id = u.id
  left join territories t on t.id = s.territory_id
  left join profiles p on p.id = coalesce(s.assigned_closer, t.closer_id);

  if length(qs) >= 3 then
    -- streets: one group per street + suburb; the street starts with the words, a word in it does (two or more
    -- words typed), or it is close to them (typos)
    select coalesce(jsonb_agg(jsonb_build_object('street', g.street, 'suburb', g.suburb, 'n', g.n, 't1', g.t1, 't2', g.t2,
      'top', (select coalesce(jsonb_agg(to_jsonb(y) order by y.score desc nulls last, y.address), '[]') from (
           select s2.site_id, s2.address, s2.suburb, s2.tier, s2.status, s2.lat, s2.lon, s2.fits_3bed, s2.fits_2bed,
             s2.crane_needed_3bed, s2.crane_needed_2bed, s2.rent_3bed_median, s2.rent_2bed_median, s2.bonds_3bed, s2.bonds_2bed,
             s2.ipa, s2.watercare_services, s2.site_m2, sc.score, sc.net
           from sites s2 cross join lateral hq_site_score(s2, st) sc
           where s2.site_id = any (g.ids)
           order by sc.score desc nulls last, s2.address limit 5) y))
      order by g.rk desc, g.sim desc, g.n desc), '[]') into r_streets
    from (
      select min(s.street_name) as street, min(s.suburb) as suburb, array_agg(s.site_id) as ids, count(*)::int as n,
        count(*) filter (where s.tier = 'tier1')::int as t1, count(*) filter (where s.tier = 'tier2')::int as t2,
        max(case when s.street_key like qs || '%' then 2 when s.street_key like '% ' || qs || '%' then 1 else 0 end) as rk,
        max(similarity(qs, s.street_key)) as sim
      from sites s
      where (s.street_key like qs || '%' or (qs like '% %' and s.street_key like '% ' || qs || '%') or s.street_key % qs)
        and (admin or s.assigned_closer = me or s.territory_id = any (terr))
      group by lower(s.street_name), lower(s.suburb)
      order by 7 desc, 8 desc, 4 desc
      limit 3) g;

    -- suburbs: starts with the words, or close to them
    select coalesce(jsonb_agg(jsonb_build_object('suburb', g.suburb, 'n', g.n, 't1', g.t1, 't2', g.t2,
      'top', (select coalesce(jsonb_agg(to_jsonb(y) order by y.score desc nulls last, y.address), '[]') from (
           select s2.site_id, s2.address, s2.suburb, s2.tier, s2.status, s2.lat, s2.lon, s2.fits_3bed, s2.fits_2bed,
             s2.crane_needed_3bed, s2.crane_needed_2bed, s2.rent_3bed_median, s2.rent_2bed_median, s2.bonds_3bed, s2.bonds_2bed,
             s2.ipa, s2.watercare_services, s2.site_m2, sc.score, sc.net
           from sites s2 cross join lateral hq_site_score(s2, st) sc
           where lower(s2.suburb) = g.ls and (admin or s2.assigned_closer = me or s2.territory_id = any (terr))
           order by sc.score desc nulls last, s2.address limit 5) y))
      order by g.rk desc, g.sim desc), '[]') into r_suburbs
    from (
      select sb.ls, min(s.suburb) as suburb, sb.rk, sb.sim, count(*)::int as n,
        count(*) filter (where s.tier = 'tier1')::int as t1, count(*) filter (where s.tier = 'tier2')::int as t2
      from (
        -- distinct suburbs by skipping along the lower(suburb) index (~180 probes instead of a 44k-row scan)
        with recursive d(ls) as (
          (select lower(suburb) from sites where suburb is not null order by lower(suburb) limit 1)
          union all
          select (select lower(s.suburb) from sites s where lower(s.suburb) > d.ls order by lower(s.suburb) limit 1)
          from d where d.ls is not null),
        k as materialized (select d.ls, hq_norm_address(d.ls) as key from d where d.ls is not null)
        select k.ls,
          case when k.key like qs || '%' then 2 when k.key like '% ' || qs || '%' then 1 else 0 end as rk,
          similarity(qs, k.key) as sim
        from k
        where k.key like qs || '%' or k.key like '% ' || qs || '%' or similarity(qs, k.key) >= 0.5
        order by 2 desc, 3 desc
        limit 6) sb
      join sites s on lower(s.suburb) = sb.ls and (admin or s.assigned_closer = me or s.territory_id = any (terr))
      group by sb.ls, sb.rk, sb.sim
      order by sb.rk desc, sb.sim desc
      limit 2) g;
  end if;

  -- leads: by phone when the text is a number, else by name
  qd := hq_norm_phone(raw);
  ql := lower(raw);
  select coalesce(jsonb_agg(to_jsonb(m) - 'sim' order by m.sim desc, m.created_at desc), '[]') into r_leads from (
    select l.id, l.name, l.phone, l.status, l.source, l.site_id, l.created_at, s.address, s.suburb, p.name as closer,
      case when raw ~ '^[0-9 ()+-]+$' then 1 else word_similarity(ql, lower(coalesce(l.name, ''))) end as sim
    from leads l
    left join sites s on s.site_id = l.site_id
    left join profiles p on p.id = l.assigned_closer
    where (l.assigned_closer = me or (admin and not p_mine))
      and case when raw ~ '^[0-9 ()+-]+$' then length(qd) >= 3 and hq_norm_phone(l.phone) like '%' || qd || '%'
               else lower(l.name) like '%' || replace(replace(replace(ql, '\', '\\'), '%', '\%'), '_', '\_') || '%'
                    or (length(ql) >= 3 and word_similarity(ql, lower(coalesce(l.name, ''))) >= 0.6) end
    order by 11 desc, l.created_at desc
    limit 5) m;

  -- not on the list: the full scanned set, when no qualifying site matched: nothing at all, or (for an address
  -- with a house number) no site starts with it, so "1/950 Whangaparaoa Rd" isn't hidden by its neighbours
  if length(qn) >= 3 and (cardinality(ids) = 0
      or (qn ~ '^[0-9]' and not exists (select 1 from sites s where s.search_key like qn || '%' and (admin or s.assigned_closer = me or s.territory_id = any (terr))))) then
    fuzzy := cardinality(ids) = 0;
    ids := array(select x.site_id from scanned_sites x where hq_norm_address(x.address) like qn || '%'
                 order by hq_norm_address(x.address) limit 5);
    if cardinality(ids) < 5 then
      ids := ids || array(select x.site_id from scanned_sites x
                          where hq_norm_address(x.address) like '% ' || qn || '%' and x.site_id <> all (ids)
                          order by hq_norm_address(x.address) limit 5 - cardinality(ids));
    end if;
    if cardinality(ids) < 5 and fuzzy then
      ids := ids || array(select x.site_id from scanned_sites x
                          where qn <% hq_norm_address(x.address) and x.site_id <> all (ids)
                          order by word_similarity(qn, hq_norm_address(x.address)) desc limit 5 - cardinality(ids));
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('site_id', x.site_id, 'address', x.address, 'suburb', x.suburb,
        'area', (select text from scanned_texts where id = x.area_id), 'status', x.status, 'tier', x.tier,
        'lead_type', x.lead_type, 'reason_codes', x.reason_codes, 'zone', (select text from scanned_texts where id = x.zone_id),
        'title_type', (select text from scanned_texts where id = x.title_id), 'site_m2', x.site_m2, 'lat', x.lat, 'lon', x.lon, 'fits_3bed', x.fits_3bed, 'fits_2bed', x.fits_2bed,
        'listed', hq_site_listed(x.site_id)) order by u.ord), '[]') into r_scanned
    from unnest(ids) with ordinality u(id, ord) join scanned_sites x on x.site_id = u.id;
  end if;

  return jsonb_build_object('sites', r_sites, 'streets', r_streets, 'suburbs', r_suburbs, 'leads', r_leads,
    'scanned', r_scanned, 'ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
end $$;

-- is this parcel on the list at all (whoever's area it is in)? Used by search_hq for the scanned lookup only.
create or replace function public.hq_site_listed(sid text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from sites where site_id = sid)
$$;

-- the older address box (leads form, downloads): same matching, same signature
create or replace function public.search_sites(q text) returns table (site_id text, address text, suburb text, lat double precision, lon double precision)
language sql stable set search_path = public, extensions as $$
  select s.site_id, s.address, s.suburb, s.lat, s.lon from sites s
  where s.site_id = q or s.search_key like '%' || hq_norm_address(q) || '%'
     or (length(hq_norm_address(q)) >= 3 and hq_norm_address(q) <% s.search_key)
     or lower(s.suburb) like lower(q) || '%'
  order by (s.site_id = q) desc, (s.search_key like hq_norm_address(q) || '%') desc,
           word_similarity(hq_norm_address(q), s.search_key) desc, s.address
  limit 20
$$;

revoke execute on function public.search_hq(text, boolean) from public, anon;
revoke execute on function public.search_remember(text, text, text) from public, anon;
revoke execute on function public.override_scanned_site(text, text, text, boolean, boolean) from public, anon;
revoke execute on function public.hq_site_listed(text) from public, anon;
revoke execute on function public.hq_site_score(public.sites, public.settings) from public, anon;
revoke execute on function public.search_sites(text) from public, anon;
grant execute on function public.search_hq(text, boolean) to authenticated;
grant execute on function public.search_remember(text, text, text) to authenticated;
grant execute on function public.override_scanned_site(text, text, text, boolean, boolean) to authenticated;
grant execute on function public.hq_site_listed(text) to authenticated;
grant execute on function public.hq_site_score(public.sites, public.settings) to authenticated;
grant execute on function public.search_sites(text) to authenticated;
