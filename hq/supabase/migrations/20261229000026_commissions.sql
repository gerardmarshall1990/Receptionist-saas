-- Commission ledger, admin Today and the money behind the forecast. Re-runnable (if not exists / create or replace).
--
-- When a deal is marked Funded (or goes straight to Delivered), three ledger rows are created once per deal:
--   closer        what we pay the closer: profile rate (when above $0) else Settings -> default commission, plus the
--                 highest bonus tier their funded deals that NZ month reach (this deal included). Neither set -> amount
--                 blank and the ledger asks for it.
--   supplier_fee  what the supplier pays us: the deal's supplier fee, else Settings -> supplier fee default.
--   lender_fee    what the lender pays us: the deal's lender fee, else the lender's referral fee, else Settings default.
-- Every row keeps `basis`: how the amount was worked out, in words. Blank inputs stay blank (never assumed).
-- A funded deal that is cancelled (or moved back before Funded): its pending rows become cancelled; paid rows stay paid
-- (money that changed hands is the admin's call). Funded again: cancelled rows are worked out afresh and go back to pending.
-- deals.closer_commission / commission_paid(_at) are kept in step with the closer row both ways, so older screens agree.

-- 1. settings: bonus tiers -------------------------------------------------------------------------------------------
create or replace function public.valid_bonus_tiers(t jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(t) = 'array' and not exists (
    select 1 from jsonb_array_elements(t) e
    where jsonb_typeof(e) <> 'object'
       or jsonb_typeof(e -> 'min_funded_in_month') <> 'number' or (e ->> 'min_funded_in_month')::numeric < 1
       or (e ->> 'min_funded_in_month')::numeric <> trunc((e ->> 'min_funded_in_month')::numeric)
       or jsonb_typeof(e -> 'bonus_per_deal') <> 'number' or (e ->> 'bonus_per_deal')::numeric < 0)
$$;
alter table public.settings add column if not exists commission_bonus_tiers jsonb not null default '[]'::jsonb;
alter table public.settings drop constraint if exists settings_commission_bonus_tiers_check;
alter table public.settings add constraint settings_commission_bonus_tiers_check check (public.valid_bonus_tiers(commission_bonus_tiers));

-- 2. ledger --------------------------------------------------------------------------------------------------------
create table if not exists public.commissions (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references public.deals (id) on delete cascade,
  kind text not null check (kind in ('closer', 'supplier_fee', 'lender_fee')),
  payee_profile uuid references public.profiles (id) on delete set null,   -- the closer (kind closer)
  payee_name text,                                                         -- closer name / supplier / lender
  amount numeric(12, 2) check (amount >= 0),                               -- blank = not set yet
  basis text not null default '',
  month date not null,                                                     -- first day of the NZ month the deal was funded
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  paid_at timestamptz,
  paid_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (deal_id, kind)
);
create index if not exists commissions_month on public.commissions (month);
create index if not exists commissions_payee on public.commissions (payee_profile);

alter table public.commissions enable row level security;
drop policy if exists commissions_admin on public.commissions;
create policy commissions_admin on public.commissions for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));
drop policy if exists commissions_own on public.commissions;
create policy commissions_own on public.commissions for select to authenticated
  using (kind = 'closer' and payee_profile = (select auth.uid()) and (select is_active_user()));
grant select, insert, update, delete on public.commissions to authenticated;
revoke all on public.commissions from anon;

-- 3. money in words (same format as lib/commissions.ts) -------------------------------------------------------------
create or replace function public.hq_money(v numeric) returns text
language sql immutable as $$
  select case when v is null then 'not set'
    when v = trunc(v) then '$' || to_char(v, 'FM999,999,999,990')
    else '$' || to_char(v, 'FM999,999,999,990.00') end
$$;
create or replace function public.hq_month_label(m date) returns text
language sql immutable as $$ select to_char(m, 'FMMon YYYY') $$;

-- The closer's amount for a deal funded in month m, the n-th funded deal of theirs that month.
create or replace function public.closer_commission_for(p_closer uuid, p_month date, p_n int,
  out amount numeric, out basis text)
language plpgsql stable security definer set search_path = public as $$
declare
  rate numeric; dflt numeric; tiers jsonb; base numeric; src text; tmin int; tbonus numeric;
begin
  select nullif(commission_per_sale, 0) into rate from profiles where id = p_closer;
  select default_commission, commission_bonus_tiers into dflt, tiers from settings where id = 1;
  if rate is not null then base := rate; src := 'Profile rate ' || hq_money(rate);
  elsif dflt is not null then base := dflt; src := 'Default commission (Settings) ' || hq_money(dflt);
  end if;
  select (e ->> 'min_funded_in_month')::int, (e ->> 'bonus_per_deal')::numeric into tmin, tbonus
  from jsonb_array_elements(coalesce(tiers, '[]')) e
  where (e ->> 'min_funded_in_month')::int <= p_n
  order by (e ->> 'min_funded_in_month')::int desc, (e ->> 'bonus_per_deal')::numeric desc limit 1;
  if base is null then
    amount := null;
    basis := 'Not set: no commission on the closer''s profile and no default commission in Settings'
      || case when tmin is not null then '. Bonus tier ' || tmin || '+ funded deals in ' || hq_month_label(p_month)
        || ' (deal ' || p_n || ' that month) would add ' || hq_money(tbonus) else '' end || '.';
  elsif tmin is not null then
    amount := base + tbonus;
    basis := src || ' + bonus tier ' || tmin || '+ funded deals in ' || hq_month_label(p_month)
      || ' (deal ' || p_n || ' that month): ' || hq_money(tbonus) || ' = ' || hq_money(amount);
  else
    amount := base;
    basis := src || case when jsonb_array_length(coalesce(tiers, '[]')) = 0 then ' (no bonus tiers set)'
      else ' (deal ' || p_n || ' funded in ' || hq_month_label(p_month) || '; no bonus tier reached)' end;
  end if;
end $$;
revoke all on function public.closer_commission_for(uuid, date, int) from public, anon, authenticated;

-- 4. create / cancel rows as a deal moves ---------------------------------------------------------------------------
create or replace function public.deal_commissions() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  is_funded boolean := new.stage::text in ('funded', 'delivered');
  was_funded boolean := tg_op = 'UPDATE' and old.stage::text in ('funded', 'delivered');
  m date; n int; c record; cname text; lname text; lfee numeric; sdflt numeric; ldflt numeric;
  s_amt numeric; s_basis text; l_amt numeric; l_basis text;
begin
  if is_funded and not was_funded then
    m := date_trunc('month', coalesce(new.funded_at, new.delivered_at, now()) at time zone 'Pacific/Auckland')::date;
    select supplier_fee_default, lender_fee_default into sdflt, ldflt from settings where id = 1;
    -- closer: count their funded deals in that NZ month, this one included
    if new.closer_id is not null then
      select count(*) into n from deals d
      where d.closer_id = new.closer_id and d.stage::text in ('funded', 'delivered')
        and date_trunc('month', coalesce(d.funded_at, d.delivered_at, now()) at time zone 'Pacific/Auckland')::date = m;
      select * into c from closer_commission_for(new.closer_id, m, greatest(n, 1));
      select nullif(name, '') into cname from profiles where id = new.closer_id;
      -- a commission already ticked paid on the deal (before the ledger) starts as paid
      insert into commissions (deal_id, kind, payee_profile, payee_name, amount, basis, month, status, paid_at)
      values (new.id, 'closer', new.closer_id, cname, c.amount, c.basis, m,
        case when new.commission_paid and c.amount is not null then 'paid' else 'pending' end,
        case when new.commission_paid and c.amount is not null then coalesce(new.commission_paid_at, now()) end)
      on conflict (deal_id, kind) do update set payee_profile = excluded.payee_profile, payee_name = excluded.payee_name,
        amount = excluded.amount, basis = excluded.basis, month = excluded.month, status = excluded.status, paid_at = excluded.paid_at, paid_by = null
      where commissions.status = 'cancelled';
    end if;
    -- supplier fee
    if new.supplier_fee is not null then s_amt := new.supplier_fee; s_basis := 'Supplier fee on the deal ' || hq_money(new.supplier_fee);
    elsif sdflt is not null then s_amt := sdflt; s_basis := 'Supplier fee default (Settings) ' || hq_money(sdflt);
    else s_basis := 'Not set: no supplier fee on the deal and no supplier fee default in Settings.';
    end if;
    insert into commissions (deal_id, kind, payee_name, amount, basis, month)
    values (new.id, 'supplier_fee', nullif(trim(new.supplier), ''), s_amt, s_basis, m)
    on conflict (deal_id, kind) do update set payee_name = excluded.payee_name, amount = excluded.amount, basis = excluded.basis,
      month = excluded.month, status = 'pending', paid_at = null, paid_by = null
    where commissions.status = 'cancelled';
    -- lender referral fee
    select l.name, l.referral_fee into lname, lfee from lenders l where l.id = new.lender_id;
    if new.lender_fee is not null then l_amt := new.lender_fee; l_basis := 'Lender fee on the deal ' || hq_money(new.lender_fee);
    elsif lfee is not null then l_amt := lfee; l_basis := lname || ' referral fee (Settings → Lenders) ' || hq_money(lfee);
    elsif ldflt is not null then l_amt := ldflt; l_basis := 'Lender fee default (Settings) ' || hq_money(ldflt);
    else l_basis := 'Not set: no lender fee on the deal, the lender has no referral fee and there is no lender fee default in Settings.';
    end if;
    insert into commissions (deal_id, kind, payee_name, amount, basis, month)
    values (new.id, 'lender_fee', coalesce(lname, nullif(trim(new.lender), '')), l_amt, l_basis, m)
    on conflict (deal_id, kind) do update set payee_name = excluded.payee_name, amount = excluded.amount, basis = excluded.basis,
      month = excluded.month, status = 'pending', paid_at = null, paid_by = null
    where commissions.status = 'cancelled';
  elsif was_funded and not is_funded then
    update commissions set status = 'cancelled',
      basis = basis || ' · Cancelled ' || to_char(now() at time zone 'Pacific/Auckland', 'FMDD Mon YYYY') || ': deal moved to '
        || replace(new.stage::text, '_', ' ') || '.'
    where deal_id = new.id and status = 'pending';
  end if;
  -- keep the closer row in step with the deal (admin edits on the deal page)
  if tg_op = 'UPDATE' then
    if new.closer_id is distinct from old.closer_id and new.closer_id is not null then
      update commissions set payee_profile = new.closer_id, payee_name = (select nullif(name, '') from profiles where id = new.closer_id)
      where deal_id = new.id and kind = 'closer' and status = 'pending';
    end if;
    if new.closer_commission is distinct from old.closer_commission and new.closer_commission is not null then
      update commissions set amount = new.closer_commission
      where deal_id = new.id and kind = 'closer' and status = 'pending' and amount is distinct from new.closer_commission;
    end if;
    if new.commission_paid is distinct from old.commission_paid then
      update commissions set status = case when new.commission_paid then 'paid' else 'pending' end,
        paid_at = case when new.commission_paid then coalesce(new.commission_paid_at, now()) end
      where deal_id = new.id and kind = 'closer' and status <> 'cancelled'
        and status <> case when new.commission_paid then 'paid' else 'pending' end;
    end if;
  end if;
  return null;
end $$;
revoke all on function public.deal_commissions() from public, anon, authenticated;
drop trigger if exists deal_commissions on public.deals;
create trigger deal_commissions after insert or update on public.deals for each row execute function public.deal_commissions();

-- 5. ledger edits: only an admin (RLS); paid needs an amount; stamp who/when; note amount changes; mirror to the deal --
create or replace function public.commission_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.deal_id is distinct from old.deal_id or new.kind is distinct from old.kind then
    raise exception 'A ledger row can''t move to another deal or kind';
  end if;
  if new.status = 'paid' and new.amount is null then
    raise exception 'Set the amount before marking it paid' using errcode = 'P0001';
  end if;
  if new.status = 'paid' and old.status <> 'paid' then
    new.paid_at := coalesce(new.paid_at, now()); new.paid_by := coalesce(new.paid_by, auth.uid());
  elsif new.status <> 'paid' then
    new.paid_at := null; new.paid_by := null;
  end if;
  if new.amount is distinct from old.amount and new.basis is not distinct from old.basis then
    new.basis := old.basis || ' · Amount set to ' || hq_money(new.amount) || ' by admin on '
      || to_char(now() at time zone 'Pacific/Auckland', 'FMDD Mon YYYY') || case when old.amount is not null then ' (was ' || hq_money(old.amount) || ')' else '' end || '.';
  end if;
  return new;
end $$;
drop trigger if exists commission_guard on public.commissions;
create trigger commission_guard before update on public.commissions for each row execute function public.commission_guard();

create or replace function public.commission_to_deal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind <> 'closer' then return null; end if;
  update deals set
    closer_commission = coalesce(new.amount, closer_commission),
    commission_paid = (new.status = 'paid'),
    commission_paid_at = case when new.status = 'paid' then new.paid_at end
  where id = new.deal_id
    and (commission_paid is distinct from (new.status = 'paid')
      or (new.amount is not null and closer_commission is distinct from new.amount)
      or (new.status = 'paid' and commission_paid_at is distinct from new.paid_at));
  return null;
end $$;
revoke all on function public.commission_to_deal() from public, anon, authenticated;
drop trigger if exists commission_to_deal on public.commissions;
create trigger commission_to_deal after insert or update on public.commissions for each row execute function public.commission_to_deal();

-- 6. admin Today: everything that needs a look today, in one call -----------------------------------------------------
create or replace function public.admin_today() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  st settings%rowtype;
  today date := (now() at time zone 'Pacific/Auckland')::date;
  day0 timestamptz := (((now() at time zone 'Pacific/Auckland')::date)::timestamp at time zone 'Pacific/Auckland');
  since timestamptz := ((((now() at time zone 'Pacific/Auckland')::date) - 1)::timestamp at time zone 'Pacific/Auckland');
begin
  if not is_admin() then raise exception 'admin only'; end if;
  select * into st from settings where id = 1;
  return jsonb_build_object(
    'today', today, 'overdue_hours', st.overdue_hours, 'knocks_since', since,
    'amber_m', st.knock_amber_m, 'red_m', st.knock_red_m, 'max_accuracy_m', st.knock_max_accuracy_m,
    'overdue_leads', (select coalesce(jsonb_agg(o order by o.since), '[]') from (
      select l.id, l.name, l.phone, l.source, l.site_id, s.address, s.suburb, l.assigned_closer as closer_id, p.name as closer,
        coalesce(l.assigned_at, l.created_at) as since,
        floor(extract(epoch from now() - coalesce(l.assigned_at, l.created_at)) / 3600)::int as hours
      from leads l left join sites s using (site_id) left join profiles p on p.id = l.assigned_closer
      where l.status = 'new' and l.first_contact_at is null
        and coalesce(l.assigned_at, l.created_at) < now() - make_interval(hours => st.overdue_hours)
      order by coalesce(l.assigned_at, l.created_at) limit 200) o),
    'stuck_deals', (select coalesce(jsonb_agg(x order by x.over desc), '[]') from (
      select a.deal_id as id, a.stage, a.entered_at, a.days_in_stage, a.limit_days, a.days_in_stage - a.limit_days as over,
        d.site_id, s.address, s.suburb, p.name as closer
      from deal_stage_age() a join deals d on d.id = a.deal_id left join sites s on s.site_id = d.site_id
        left join profiles p on p.id = d.closer_id
      where a.stuck limit 200) x),
    'cooling_off_today', (select coalesce(jsonb_agg(x order by x.address), '[]') from (
      select d.id, d.stage, d.signed_at, d.cooling_off_until, d.site_id, s.address, s.suburb, p.name as closer
      from deals d left join sites s on s.site_id = d.site_id left join profiles p on p.id = d.closer_id
      where d.cooling_off_until = today and d.stage::text in ('signed', 'site_check') limit 200) x),
    'suspicious', (select coalesce(jsonb_agg(x order by x.at desc), '[]') from (
      select a.id, a.type, a.site_id, s.address, s.suburb, a.closer_id, p.name as closer, coalesce(a.recorded_at, a.created_at) as at,
        a.distance_m, a.distance_ref, a.gps_accuracy,
        knock_flag(a.distance_m, a.gps_accuracy, st.knock_amber_m, st.knock_red_m, st.knock_max_accuracy_m) as flag
      from activities a left join sites s using (site_id) left join profiles p on p.id = a.closer_id
      where a.closer_id is not null and a.type::text not in ('admin_note', 'override')
        and coalesce(a.recorded_at, a.created_at) >= since and coalesce(a.recorded_at, a.created_at) <= now() + interval '1 day'
        and knock_flag(a.distance_m, a.gps_accuracy, st.knock_amber_m, st.knock_red_m, st.knock_max_accuracy_m) in ('amber', 'red')
      order by coalesce(a.recorded_at, a.created_at) desc limit 200) x),
    'visits_today', (select coalesce(jsonb_agg(x order by x.scheduled_at), '[]') from (
      select v.id, v.lead_id, v.scheduled_at, v.outcome, v.closer_id, p.name as closer, l.name, l.phone, l.site_id, s.address, s.suburb
      from visits v join leads l on l.id = v.lead_id left join sites s on s.site_id = l.site_id left join profiles p on p.id = v.closer_id
      where v.scheduled_at >= day0 and v.scheduled_at < ((today + 1)::timestamp at time zone 'Pacific/Auckland')
      limit 200) x)
  );
end $$;
revoke all on function public.admin_today() from public, anon;
grant execute on function public.admin_today() to authenticated;
