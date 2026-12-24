-- Council development contributions + Watercare Infrastructure Growth Charge, and the 3-bed now 65 m².
-- DC  = DC per HUE (normal or Investment Priority Area) x HUE factor (small unit <= small_unit_max_m2, else large).
-- IGC = Watercare charge for a small or large unit. A blank IGC means "not confirmed yet": it is left out of the
--       all-in cost and shown under "Not yet counted" on the offer.
alter table public.settings
  add column if not exists gfa_3bed numeric not null default 65,           -- gross floor area outside the walls (6.0 x 10.8 m)
  add column if not exists gfa_2bed numeric not null default 55,
  add column if not exists small_unit_max_m2 numeric not null default 65,  -- <= this: small HUE factor and small IGC
  add column if not exists dc_per_hue_normal numeric not null default 20400,
  add column if not exists dc_per_hue_ipa numeric not null default 49000,
  add column if not exists hue_factor_small numeric not null default 0.6,
  add column if not exists hue_factor_large numeric not null default 0.8,
  add column if not exists igc_small numeric,                               -- blank until confirmed with Watercare
  add column if not exists igc_large numeric default 29348;

-- Investment Priority Area tag per site (Contributions Policy 2025 funding areas).
alter table public.sites
  add column if not exists ipa boolean,          -- null = not tagged yet (costed at the normal rate)
  add column if not exists ipa_area text,        -- funding area name when ipa = true
  add column if not exists ipa_source text;      -- which map/data the tag came from

-- Cost breakdown from the live settings; all_in_cost = the total.
create or replace function public.cost_breakdown(product text, crane boolean, ipa boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'unit', b.unit, 'site', b.site_costs, 'crane', b.crane, 'dc', b.dc, 'igc', b.igc,
    'total', b.unit + b.site_costs + b.crane + b.dc + coalesce(b.igc, 0))
  from (
    select case when product = '3bed' then s.price_3bed else s.price_2bed end as unit,
           case when product = '3bed' then s.site_costs_3bed else s.site_costs_2bed end as site_costs,
           case when coalesce(crane, false) then s.crane_cost else 0 end as crane,
           round(case when coalesce(ipa, false) then s.dc_per_hue_ipa else s.dc_per_hue_normal end
                 * case when (case when product = '3bed' then s.gfa_3bed else s.gfa_2bed end) <= s.small_unit_max_m2
                        then s.hue_factor_small else s.hue_factor_large end, 2) as dc,
           case when (case when product = '3bed' then s.gfa_3bed else s.gfa_2bed end) <= s.small_unit_max_m2
                then s.igc_small else s.igc_large end as igc
    from settings s where s.id = 1) b
$$;

drop function if exists public.all_in_cost(text, boolean);
create or replace function public.all_in_cost(product text, crane boolean, ipa boolean default false) returns numeric
language sql stable security definer set search_path = public as $$
  select (public.cost_breakdown(product, crane, ipa) ->> 'total')::numeric
$$;
revoke execute on function public.cost_breakdown(text, boolean, boolean) from public, anon;
revoke execute on function public.all_in_cost(text, boolean, boolean) from public, anon;
grant execute on function public.cost_breakdown(text, boolean, boolean) to authenticated, service_role;
grant execute on function public.all_in_cost(text, boolean, boolean) to authenticated, service_role;

-- map payload gains index 19 = ipa
create or replace function public.map_points() returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(
    s.site_id, round(s.lat::numeric, 6), round(s.lon::numeric, 6), case when s.tier = 'tier1' then 1 else 2 end,
    s.status, s.territory_id, s.assigned_closer, s.area, s.suburb, s.fits_3bed, coalesce(s.crane_needed_3bed, false),
    coalesce(s.crane_needed_2bed, false), s.has_lead, s.do_not_knock,
    case when s.last_activity_at is null then null else floor(extract(epoch from s.last_activity_at)) end,
    round(s.site_m2), s.rent_3bed_median, s.rent_2bed_median, s.fits_2bed, coalesce(s.ipa, false))), '[]'::jsonb)
  from sites s
$$;

-- the public offer page needs the IPA tag and the new settings
create or replace function public.public_site(sid text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'site_id', s.site_id, 'address', s.address, 'suburb', s.suburb, 'site_m2', s.site_m2, 'sa2', s.sa2,
    'fits_3bed', s.fits_3bed, 'fits_2bed', s.fits_2bed,
    'crane_needed_3bed', s.crane_needed_3bed, 'crane_needed_2bed', s.crane_needed_2bed,
    'rent_3bed_median', s.rent_3bed_median, 'rent_2bed_median', s.rent_2bed_median,
    'rent_3bed_source', s.rent_3bed_source, 'rent_2bed_source', s.rent_2bed_source, 'ipa', coalesce(s.ipa, false),
    'plan', (select plan from site_plans p where p.site_id = s.site_id),
    'settings', (select jsonb_build_object('rate', rate, 'term_years', term_years, 'crane_cost', crane_cost,
        'price_3bed', price_3bed, 'site_costs_3bed', site_costs_3bed, 'price_2bed', price_2bed,
        'site_costs_2bed', site_costs_2bed, 'contact_phone', contact_phone, 'website', website,
        'gfa_3bed', gfa_3bed, 'gfa_2bed', gfa_2bed, 'small_unit_max_m2', small_unit_max_m2,
        'dc_per_hue_normal', dc_per_hue_normal, 'dc_per_hue_ipa', dc_per_hue_ipa,
        'hue_factor_small', hue_factor_small, 'hue_factor_large', hue_factor_large,
        'igc_small', igc_small, 'igc_large', igc_large)
      from settings where id = 1))
  from sites s where s.site_id = sid
$$;
