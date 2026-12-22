-- Plus One HQ schema. Site columns mirror granny-site-finder/output/auckland_tier1_tier2_deduped.csv:
--   "3bed_<x>" -> "<x>_3bed", "2bed_<x>" -> "<x>_2bed" (Postgres identifiers can't start with a digit unquoted),
--   CSV "status" (the rules verdict, always "pass" here) -> rules_status (status is the campaign status).

create extension if not exists pgcrypto;

create type public.user_role as enum ('admin', 'closer');
create type public.activity_type as enum (
  'flyer_delivered', 'knocked', 'no_answer', 'not_interested', 'renting_landlord_pack',
  'no_hawkers', 'lead', 'visit_booked', 'signed', 'admin_note');
create type public.lead_source as enum ('qr', 'door', 'ad', 'referral', 'property_manager');
create type public.lead_status as enum ('new', 'contacted', 'visit_booked', 'won', 'lost');
create type public.deal_stage as enum ('signed', 'in_finance', 'approved', 'funded', 'cancelled');
create type public.product as enum ('3bed', '2bed');

-- people -------------------------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '',
  phone text,
  email text,
  role public.user_role not null default 'closer',
  active boolean not null default true,
  commission_per_sale numeric(12, 2) not null default 0,
  created_at timestamptz not null default now()
);

-- one-row settings --------------------------------------------------------------------------------
create table public.settings (
  id int primary key default 1 check (id = 1),
  rate numeric(6, 3) not null default 8,                -- % a year
  term_years int not null default 30,
  crane_cost numeric(12, 2) not null default 4000,
  price_3bed numeric(12, 2) not null default 200000,    -- supplier price, 70 m² 3-bed
  site_costs_3bed numeric(12, 2) not null default 45000,
  price_2bed numeric(12, 2) not null default 160000,    -- supplier price, 55 m² 2-bed
  site_costs_2bed numeric(12, 2) not null default 30000,
  our_fee numeric(12, 2) not null default 0,            -- default fee per deal (editable on each deal)
  contact_phone text not null default '',
  website text not null default '',
  overdue_hours int not null default 24,
  closer_route_size int not null default 60,
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1);

-- campaigns & territories -------------------------------------------------------------------------
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  tier text not null default 'tier1' check (tier in ('tier1', 'tier2', 'all')),
  area text,
  start_date date,
  end_date date,
  target_sales int not null default 0,
  created_at timestamptz not null default now()
);

create table public.territories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  polygon jsonb,                                        -- GeoJSON Polygon geometry (lng, lat)
  closer_id uuid references public.profiles (id) on delete set null,
  campaign_id uuid references public.campaigns (id) on delete set null,
  colour text not null default '#1F4D3A',
  created_at timestamptz not null default now()
);
create index on public.territories (closer_id);
create index on public.territories (campaign_id);

-- sites ---------------------------------------------------------------------------------------------
create table public.sites (
  site_id text primary key,
  area text, rank int, address text, suburb text, rules_status text, tier text, lead_type text,
  reason_codes text, reasons text, zone text, title_type text, legal_description text,
  site_m2 numeric, n_addresses int, outline_classes text, best_clearance_m numeric,
  fits_3bed boolean, footprint_3bed text, rotation_3bed numeric, clearance_m_3bed numeric, rear_yard_3bed boolean,
  slope_mean_3bed numeric, access_m_3bed numeric, hazard_m_3bed numeric, flowpath_m_3bed numeric, coverage_3bed numeric,
  crane_needed_3bed boolean, all_in_cost_3bed numeric, tier1_3bed boolean,
  fits_2bed boolean, footprint_2bed text, rotation_2bed numeric, clearance_m_2bed numeric, rear_yard_2bed boolean,
  slope_mean_2bed numeric, access_m_2bed numeric, hazard_m_2bed numeric, flowpath_m_2bed numeric, coverage_2bed numeric,
  crane_needed_2bed boolean, all_in_cost_2bed numeric, tier1_2bed boolean,
  sa2 text,
  rent_3bed_lq numeric, rent_3bed_median numeric, rent_3bed_uq numeric, bonds_3bed numeric, rent_3bed_source text,
  rent_2bed_lq numeric, rent_2bed_median numeric, rent_2bed_uq numeric, bonds_2bed numeric, rent_2bed_source text,
  nztm_x int, nztm_y int, lat double precision, lon double precision, geomaps text, satellite text,
  -- campaign fields
  territory_id uuid references public.territories (id) on delete set null,
  status text not null default 'new' check (status in (
    'new', 'flyer_delivered', 'knocked', 'no_answer', 'not_interested', 'renting_landlord_pack',
    'no_hawkers', 'lead', 'visit_booked', 'signed')),
  assigned_closer uuid references public.profiles (id) on delete set null,
  last_activity_at timestamptz,
  do_not_knock boolean not null default false,
  has_lead boolean not null default false
);
create index on public.sites (territory_id);
create index on public.sites (assigned_closer);
create index on public.sites (tier, area);
create index on public.sites (suburb);

-- plan geometry for the offer page 2 and the door screen (NZTM metres relative to the parcel centroid)
create table public.site_plans (
  site_id text primary key references public.sites (site_id) on delete cascade,
  plan jsonb not null
);

-- activity log (append-only) ------------------------------------------------------------------------
create table public.activities (
  id bigint generated always as identity primary key,
  client_id uuid unique,                                -- set by the phone app so offline retries can't duplicate
  site_id text not null references public.sites (site_id),
  closer_id uuid references public.profiles (id),       -- who; null for a public QR submission
  type public.activity_type not null,
  note text,
  lat double precision, lng double precision, gps_accuracy double precision,
  recorded_at timestamptz,                              -- device time when saved offline (created_at = server receipt)
  created_at timestamptz not null default now()
);
create index on public.activities (site_id, created_at desc);
create index on public.activities (closer_id, created_at desc);
create index on public.activities (created_at desc);

-- leads, visits, deals ------------------------------------------------------------------------------
create table public.leads (
  id uuid primary key default gen_random_uuid(),
  site_id text references public.sites (site_id),
  source public.lead_source not null,
  name text, phone text, email text, best_time text,
  status public.lead_status not null default 'new',
  assigned_closer uuid references public.profiles (id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  assigned_at timestamptz default now(),               -- when the current closer got it (overdue clock starts here)
  first_contact_at timestamptz
);
create index on public.leads (assigned_closer);
create index on public.leads (site_id);
create index on public.leads (status, created_at);

create table public.visits (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads (id) on delete cascade,
  closer_id uuid references public.profiles (id),
  scheduled_at timestamptz not null,
  outcome text,
  notes text,
  created_at timestamptz not null default now()
);
create index on public.visits (closer_id, scheduled_at);

create table public.deals (
  id uuid primary key default gen_random_uuid(),
  site_id text references public.sites (site_id),
  lead_id uuid references public.leads (id) on delete set null,
  closer_id uuid references public.profiles (id),
  product public.product not null,
  supplier text, lender text,
  stage public.deal_stage not null default 'signed',
  all_in_cost numeric(12, 2),
  our_fee numeric(12, 2),
  closer_commission numeric(12, 2),
  fee_paid boolean not null default false, fee_paid_at timestamptz,
  commission_paid boolean not null default false, commission_paid_at timestamptz,
  signed_at timestamptz default now(), in_finance_at timestamptz, approved_at timestamptz,
  funded_at timestamptz, cancelled_at timestamptz,
  notes text,
  created_at timestamptz not null default now()
);
create index on public.deals (closer_id);

-- mailers & downloads -----------------------------------------------------------------------------
create table public.mailer_batches (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  site_ids text[] not null default '{}',
  created_by uuid references public.profiles (id),
  pdf_url text,
  created_at timestamptz not null default now()
);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null,                                   -- mailers | offers | route_sheets | csv
  params jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  progress int not null default 0,
  total int not null default 0,
  file_path text,                                       -- path in the private "downloads" bucket
  parts text[] not null default '{}',
  error text,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
