-- Gentler running-cost defaults: a new build under warranty needs little upkeep, and owners are assumed to
-- self-manage. The property-manager fee is kept as its own setting for the "Using a property manager?" line.
alter table public.settings
  alter column run_maintenance_week set default 12,
  alter column letting_fee_pct set default 0,
  add column if not exists pm_letting_fee_pct numeric not null default 9.2;
update public.settings set run_maintenance_week = 12, letting_fee_pct = 0
  where run_maintenance_week = 35 and letting_fee_pct = 9.2;   -- only rows still on the old defaults

-- public page gets the property-manager fee too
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
        'run_maintenance_week', run_maintenance_week, 'letting_fee_pct', letting_fee_pct, 'pm_letting_fee_pct', pm_letting_fee_pct,
        'vacancy_weeks', vacancy_weeks, 'rent_factor_pct', rent_factor_pct)
      from settings where id = 1))
  from sites s where s.site_id = sid
$$;

revoke execute on function public.public_site(text) from public;
grant execute on function public.public_site(text) to anon, authenticated;
