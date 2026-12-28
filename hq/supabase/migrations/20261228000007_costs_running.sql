-- Every cost counted, no blanks: Watercare IGC confirmed, PIM fee, typical running costs, granny flat rent factor.
--
-- Watercare Infrastructure Growth Charge 2026/27 (metropolitan, water + wastewater):
--   igc_large = $29,348.46 for a unit over small_unit_max_m2; igc_small = two-thirds of that = $19,565.64.
--   A site connecting to only one of water or wastewater pays igc_single_service_share (default half).
-- PIM (project information memorandum) fee: pim_fee, default $537.
-- Running costs (per week unless noted) are shown on the offer as "Typical running costs"; they are not part of
-- the all-in (capital) cost:
--   run_rates_week, run_insurance_week, run_maintenance_week, letting_fee_pct (% of rent, incl. GST),
--   vacancy_weeks (weeks a year without rent).
-- rent_factor_pct: granny flat rent as a % of the SA2 house bond median (default 100).

update public.settings set igc_small = 19565.64 where igc_small is null;
update public.settings set igc_large = 29348.46 where igc_large is null or igc_large = 29348;
alter table public.settings
  alter column igc_small set default 19565.64,
  alter column igc_small set not null,
  alter column igc_large set default 29348.46,
  alter column igc_large set not null,
  add column if not exists igc_single_service_share numeric not null default 0.5,
  add column if not exists pim_fee numeric not null default 537,
  add column if not exists run_rates_week numeric not null default 20,
  add column if not exists run_insurance_week numeric not null default 25,
  add column if not exists run_maintenance_week numeric not null default 35,
  add column if not exists letting_fee_pct numeric not null default 9.2,
  add column if not exists vacancy_weeks numeric not null default 2,
  add column if not exists rent_factor_pct numeric not null default 100;

-- which Watercare services the flat connects to (both = full IGC; water or wastewater only = single-service share)
alter table public.sites
  add column if not exists watercare_services text not null default 'both'
    check (watercare_services in ('both', 'water', 'wastewater'));

drop function if exists public.all_in_cost(text, boolean, boolean);
drop function if exists public.cost_breakdown(text, boolean, boolean);
create or replace function public.cost_breakdown(product text, crane boolean, ipa boolean default false, services text default 'both')
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'unit', b.unit, 'site', b.site_costs, 'crane', b.crane, 'pim', b.pim, 'dc', b.dc, 'igc', b.igc,
    'total', b.unit + b.site_costs + b.crane + b.pim + b.dc + b.igc)
  from (
    select case when product = '3bed' then s.price_3bed else s.price_2bed end as unit,
           case when product = '3bed' then s.site_costs_3bed else s.site_costs_2bed end as site_costs,
           case when coalesce(crane, false) then s.crane_cost else 0 end as crane,
           s.pim_fee as pim,
           round(case when coalesce(ipa, false) then s.dc_per_hue_ipa else s.dc_per_hue_normal end
                 * case when (case when product = '3bed' then s.gfa_3bed else s.gfa_2bed end) <= s.small_unit_max_m2
                        then s.hue_factor_small else s.hue_factor_large end, 2) as dc,
           round((case when (case when product = '3bed' then s.gfa_3bed else s.gfa_2bed end) <= s.small_unit_max_m2
                       then s.igc_small else s.igc_large end)
                 * case when coalesce(services, 'both') = 'both' then 1 else s.igc_single_service_share end, 2) as igc
    from settings s where s.id = 1) b
$$;
create or replace function public.all_in_cost(product text, crane boolean, ipa boolean default false, services text default 'both')
returns numeric language sql stable security definer set search_path = public as $$
  select (public.cost_breakdown(product, crane, ipa, services) ->> 'total')::numeric
$$;
revoke execute on function public.cost_breakdown(text, boolean, boolean, text) from public, anon;
revoke execute on function public.all_in_cost(text, boolean, boolean, text) from public, anon;
grant execute on function public.cost_breakdown(text, boolean, boolean, text) to authenticated, service_role;
grant execute on function public.all_in_cost(text, boolean, boolean, text) to authenticated, service_role;

-- map payload gains index 20 = watercare_services
create or replace function public.map_points() returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(
    s.site_id, round(s.lat::numeric, 6), round(s.lon::numeric, 6), case when s.tier = 'tier1' then 1 else 2 end,
    s.status, s.territory_id, s.assigned_closer, s.area, s.suburb, s.fits_3bed, coalesce(s.crane_needed_3bed, false),
    coalesce(s.crane_needed_2bed, false), s.has_lead, s.do_not_knock,
    case when s.last_activity_at is null then null else floor(extract(epoch from s.last_activity_at)) end,
    round(s.site_m2), s.rent_3bed_median, s.rent_2bed_median, s.fits_2bed, coalesce(s.ipa, false),
    s.watercare_services)), '[]'::jsonb)
  from sites s
$$;

-- public QR page: new settings, the services flag, rent quartiles and the local contact's first name
create or replace function public.public_site(sid text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'site_id', s.site_id, 'address', s.address, 'suburb', s.suburb, 'site_m2', s.site_m2, 'sa2', s.sa2,
    'fits_3bed', s.fits_3bed, 'fits_2bed', s.fits_2bed,
    'crane_needed_3bed', s.crane_needed_3bed, 'crane_needed_2bed', s.crane_needed_2bed,
    'rent_3bed_median', s.rent_3bed_median, 'rent_2bed_median', s.rent_2bed_median,
    'rent_3bed_source', s.rent_3bed_source, 'rent_2bed_source', s.rent_2bed_source, 'ipa', coalesce(s.ipa, false),
    'watercare_services', s.watercare_services,
    'closer_name', (select split_part(p.name, ' ', 1) from profiles p
                    where p.id = coalesce(s.assigned_closer, (select t.closer_id from territories t where t.id = s.territory_id))
                      and p.active),
    'plan', (select plan from site_plans p where p.site_id = s.site_id),
    'settings', (select jsonb_build_object('rate', rate, 'term_years', term_years, 'crane_cost', crane_cost,
        'price_3bed', price_3bed, 'site_costs_3bed', site_costs_3bed, 'price_2bed', price_2bed,
        'site_costs_2bed', site_costs_2bed, 'contact_phone', contact_phone, 'website', website,
        'gfa_3bed', gfa_3bed, 'gfa_2bed', gfa_2bed, 'small_unit_max_m2', small_unit_max_m2,
        'dc_per_hue_normal', dc_per_hue_normal, 'dc_per_hue_ipa', dc_per_hue_ipa,
        'hue_factor_small', hue_factor_small, 'hue_factor_large', hue_factor_large,
        'igc_small', igc_small, 'igc_large', igc_large, 'igc_single_service_share', igc_single_service_share,
        'pim_fee', pim_fee, 'run_rates_week', run_rates_week, 'run_insurance_week', run_insurance_week,
        'run_maintenance_week', run_maintenance_week, 'letting_fee_pct', letting_fee_pct,
        'vacancy_weeks', vacancy_weeks, 'rent_factor_pct', rent_factor_pct)
      from settings where id = 1))
  from sites s where s.site_id = sid
$$;
revoke execute on function public.public_site(text) from public;
grant execute on function public.public_site(text) to anon, authenticated;
