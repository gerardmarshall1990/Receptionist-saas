-- Fresh hiring signal from the Adzuna jobs API (owner, 2026-12-20): receptionist / front desk / front office
-- ads in US, CA, GB, AU. A posting matched to one business becomes the `hiring_job_post` signal (strong pain);
-- posted within 14 days = top priority (flag `hiring_fresh`, dial band `1-hiring-fresh`).
create table if not exists job_postings (
  id            text primary key,              -- 'adzuna:<country>:<adzuna id>'
  source        text not null,
  country       text not null,
  title         text not null,
  company       text,
  company_key   text,
  area          text[] not null default '{}',
  state         text,
  city          text,
  posted_at     timestamptz not null,
  redirect_url  text not null,
  fetched_at    timestamptz not null default now(),
  business_id   uuid references businesses (id) on delete set null,
  match_method  text,
  matched_at    timestamptz
);
create index if not exists job_postings_match_idx on job_postings (country, company_key) where business_id is null;
create index if not exists job_postings_business_idx on job_postings (business_id);
