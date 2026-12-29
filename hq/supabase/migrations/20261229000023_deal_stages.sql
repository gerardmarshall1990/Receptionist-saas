-- Deal stages: Signed -> Site check -> Finance submitted -> Approved -> Funded -> Delivered (or Cancelled).
-- "In finance" is renamed to "Finance submitted" (no deals existed when this ran); stage dates follow.
alter type public.deal_stage rename value 'in_finance' to 'finance_submitted';
alter type public.deal_stage add value if not exists 'site_check' after 'signed';
alter type public.deal_stage add value if not exists 'delivered' after 'funded';
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'deals' and column_name = 'in_finance_at') then
    alter table public.deals rename column in_finance_at to finance_submitted_at;
  end if;
end $$;
alter table public.deals add column if not exists site_check_at timestamptz;
alter table public.deals add column if not exists delivered_at timestamptz;

create or replace function public.on_deal_change() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' and new.closer_commission is null and new.closer_id is not null then
    select commission_per_sale into new.closer_commission from profiles where id = new.closer_id;
  end if;
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then
    case new.stage::text
      when 'signed' then new.signed_at := coalesce(new.signed_at, now());
      when 'site_check' then new.site_check_at := coalesce(new.site_check_at, now());
      when 'finance_submitted' then new.finance_submitted_at := coalesce(new.finance_submitted_at, now());
      when 'approved' then new.approved_at := coalesce(new.approved_at, now());
      when 'funded' then new.funded_at := coalesce(new.funded_at, now());
      when 'delivered' then new.delivered_at := coalesce(new.delivered_at, now());
      when 'cancelled' then new.cancelled_at := coalesce(new.cancelled_at, now());
      else null;
    end case;
  end if;
  if new.fee_paid and not coalesce(old.fee_paid, false) then new.fee_paid_at := coalesce(new.fee_paid_at, now()); end if;
  if new.commission_paid and not coalesce(old.commission_paid, false) then
    new.commission_paid_at := coalesce(new.commission_paid_at, now());
  end if;
  return new;
end $$;

CREATE OR REPLACE FUNCTION public.dashboard(p_campaign uuid DEFAULT NULL::uuid, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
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
      'in_finance', (select count(*) from d where stage::text in ('site_check', 'finance_submitted', 'approved')),
      'funded', (select count(*) from d where funded_at >= since),
      'fees_to_come', (select coalesce(sum(our_fee), 0) from d where stage <> 'cancelled' and not fee_paid),
      'fees_received', (select coalesce(sum(our_fee), 0) from d where fee_paid and fee_paid_at >= since)),
    'funnel', jsonb_build_array(
      jsonb_build_object('stage', 'Doors knocked', 'n', (select count(distinct site_id) from door)),
      jsonb_build_object('stage', 'Leads', 'n', (select count(*) from l)),
      jsonb_build_object('stage', 'Visits booked', 'n', (select count(*) from v)),
      jsonb_build_object('stage', 'Signed', 'n', (select count(*) from d where signed_at >= since and stage <> 'cancelled')),
      jsonb_build_object('stage', 'In finance', 'n', (select count(*) from d where stage::text in ('finance_submitted', 'approved', 'funded', 'delivered') and coalesce(finance_submitted_at, approved_at, funded_at, delivered_at) >= since)),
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
end $function$;

-- Cooling-off: a site check may happen during cooling-off; finance submitted, approved, funded and delivered may not
-- (from any earlier stage). Cancelling is always allowed.
create or replace function public.deal_cooling_off() returns trigger
language plpgsql set search_path = public as $$
declare
  today date := (now() at time zone 'Pacific/Auckland')::date;
begin
  if tg_op = 'INSERT' or new.signed_at is distinct from old.signed_at then
    new.cooling_off_until := case when new.signed_at is null then null else nz_add_working_days(
      (new.signed_at at time zone 'Pacific/Auckland')::date, (select cooling_off_working_days from settings where id = 1)) end;
  elsif new.cooling_off_until is distinct from old.cooling_off_until and old.cooling_off_until is not null then
    raise exception 'The cooling-off date follows the signing date and can''t be changed by hand';
  end if;
  if new.stage::text not in ('signed', 'site_check', 'cancelled') and (tg_op = 'INSERT' or new.stage is distinct from old.stage)
     and new.cooling_off_until is not null and today <= new.cooling_off_until then
    raise exception 'Cooling-off until %: this deal can''t move to % before %. It can be cancelled.',
      to_char(new.cooling_off_until, 'FMDy FMDD Mon YYYY'), replace(new.stage::text, '_', ' '),
      to_char(new.cooling_off_until + 1, 'FMDy FMDD Mon YYYY')
      using errcode = 'P0001', hint = 'Cooling-off: NZ working days after signing (Settings → Cooling-off)';
  end if;
  return new;
end $$;
