-- Deal flow groundwork shared by the pipeline board, lender pack, commission ledger, admin Today and forecast.
-- Money figures and probabilities default to blank: nothing is forecast or paid on numbers the owner hasn't entered.
alter table public.settings
  add column if not exists deal_alert_site_check_days int not null default 5 check (deal_alert_site_check_days > 0),
  add column if not exists deal_alert_finance_days int not null default 7 check (deal_alert_finance_days > 0),
  add column if not exists deal_alert_approved_days int not null default 10 check (deal_alert_approved_days > 0),
  add column if not exists stage_prob_signed numeric check (stage_prob_signed between 0 and 100),
  add column if not exists stage_prob_site_check numeric check (stage_prob_site_check between 0 and 100),
  add column if not exists stage_prob_finance_submitted numeric check (stage_prob_finance_submitted between 0 and 100),
  add column if not exists stage_prob_approved numeric check (stage_prob_approved between 0 and 100),
  add column if not exists stage_prob_funded numeric check (stage_prob_funded between 0 and 100),
  add column if not exists default_commission numeric check (default_commission >= 0),
  add column if not exists supplier_fee_default numeric check (supplier_fee_default >= 0),
  add column if not exists lender_fee_default numeric check (lender_fee_default >= 0);

create table if not exists public.lenders (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  contact_name text not null default '',
  email text not null default '',
  phone text not null default '',
  referral_fee numeric check (referral_fee >= 0),      -- blank = settings.lender_fee_default
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.lenders enable row level security;
drop policy if exists lenders_admin on public.lenders;
create policy lenders_admin on public.lenders for all to authenticated using ((select is_admin())) with check ((select is_admin()));
grant select, insert, update, delete on public.lenders to authenticated;
revoke all on public.lenders from anon;

alter table public.deals
  add column if not exists lender_id uuid references public.lenders (id) on delete set null,
  add column if not exists supplier_fee numeric check (supplier_fee >= 0),   -- expected supplier fee for this deal (blank = default)
  add column if not exists lender_fee numeric check (lender_fee >= 0);       -- expected lender referral fee (blank = lender/default)

-- Days in the current stage and the alert line for it (stages with no line: never stuck).
-- Site check -> deal_alert_site_check_days; Finance submitted -> deal_alert_finance_days; Approved (to funded) -> deal_alert_approved_days.
create or replace function public.deal_stage_age() returns table (
  deal_id uuid, stage text, entered_at timestamptz, days_in_stage int, limit_days int, stuck boolean)
language sql stable security definer set search_path = public as $$
  with s as (select * from settings where id = 1),
  d as (
    select d.id, d.stage::text as stage,
      case d.stage::text when 'signed' then d.signed_at when 'site_check' then d.site_check_at
        when 'finance_submitted' then d.finance_submitted_at when 'approved' then d.approved_at
        when 'funded' then d.funded_at when 'delivered' then d.delivered_at when 'cancelled' then d.cancelled_at end as entered_at
    from deals d
    where is_admin() or d.closer_id = auth.uid()
  )
  select d.id, d.stage, d.entered_at,
    floor(extract(epoch from now() - d.entered_at) / 86400)::int,
    case d.stage when 'site_check' then s.deal_alert_site_check_days when 'finance_submitted' then s.deal_alert_finance_days
      when 'approved' then s.deal_alert_approved_days end,
    coalesce(floor(extract(epoch from now() - d.entered_at) / 86400) >= case d.stage when 'site_check' then s.deal_alert_site_check_days
      when 'finance_submitted' then s.deal_alert_finance_days when 'approved' then s.deal_alert_approved_days end, false)
  from d, s
$$;
revoke all on function public.deal_stage_age() from public, anon;
grant execute on function public.deal_stage_age() to authenticated;
