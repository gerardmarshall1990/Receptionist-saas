-- Pipeline board, stuck-deal alerts and the lender pack. Re-runnable (if not exists / create or replace / guarded).
--
-- 1. deals.stage_entered_at: when the deal entered its current stage. The per-stage dates (signed_at, site_check_at …)
--    keep the FIRST time a stage was reached, so a deal moved back to a stage it had been in would otherwise count its
--    days from the first visit. deal_stage_age() now reads stage_entered_at (falling back to the stage date).
-- 2. deal_log: what happened to a deal (stage moves, agreement uploads, lender pack downloads and sends, stuck alerts),
--    written only by triggers and the server; admins read it on the deal page.
-- 3. Stuck alerts: queue_stuck_deal_alerts() (server only) finds deals past their stage's alert line (Settings → Deal
--    alerts) and, once per deal per stage entry (deal_stage_alerts primary key), gives every active admin an in-app
--    notification and an email in the outbox. Called by /api/notify/run, which pg_cron already calls every minute.
-- 4. Signed agreement: private Storage bucket 'deal-docs' (PDF / JPG / PNG, 10 MB), admin-only; path on the deal.
-- 5. Lender pack emails: outbox kinds 'lender_pack' and 'deal_stuck'; email template in Settings → Lenders.

-- 1. stage entry time ------------------------------------------------------------------------------------------------
alter table public.deals add column if not exists stage_entered_at timestamptz;
update public.deals d set stage_entered_at = coalesce((to_jsonb(d) ->> (d.stage::text || '_at'))::timestamptz, d.created_at)
where stage_entered_at is null;

-- runs after deal_change (stage dates) and deal_cooling_off: trigger names fire in alphabetical order
create or replace function public.deal_stage_entered() returns trigger
language plpgsql set search_path = public as $$
declare
  stage_at timestamptz := (to_jsonb(new) ->> (new.stage::text || '_at'))::timestamptz;
  old_at timestamptz;
begin
  if tg_op = 'INSERT' then
    new.stage_entered_at := coalesce(new.stage_entered_at, stage_at, now());
    return new;
  end if;
  old_at := (to_jsonb(old) ->> (new.stage::text || '_at'))::timestamptz;
  if new.stage is distinct from old.stage then
    -- first time in this stage (or its date set in the same save): the stage date; back in a stage: now
    new.stage_entered_at := case when stage_at is distinct from old_at and stage_at is not null then stage_at else now() end;
  elsif stage_at is distinct from old_at and stage_at is not null and new.stage_entered_at is not distinct from old.stage_entered_at then
    new.stage_entered_at := stage_at;   -- the current stage's date corrected by hand
  end if;
  return new;
end $$;
drop trigger if exists deal_stage_entered on public.deals;
create trigger deal_stage_entered before insert or update on public.deals for each row execute function public.deal_stage_entered();

create or replace function public.deal_stage_age() returns table (
  deal_id uuid, stage text, entered_at timestamptz, days_in_stage int, limit_days int, stuck boolean)
language sql stable security definer set search_path = public as $$
  with s as (select * from settings where id = 1),
  d as (
    select d.id, d.stage::text as stage,
      coalesce(d.stage_entered_at, case d.stage::text when 'signed' then d.signed_at when 'site_check' then d.site_check_at
        when 'finance_submitted' then d.finance_submitted_at when 'approved' then d.approved_at
        when 'funded' then d.funded_at when 'delivered' then d.delivered_at when 'cancelled' then d.cancelled_at end) as entered_at
    from deals d
    where auth.uid() is null or is_admin() or d.closer_id = auth.uid()
  ),
  l as (
    select d.*, case d.stage when 'site_check' then s.deal_alert_site_check_days when 'finance_submitted' then s.deal_alert_finance_days
      when 'approved' then s.deal_alert_approved_days end as limit_days,
      floor(extract(epoch from now() - d.entered_at) / 86400)::int as days
    from d, s
  )
  select l.id, l.stage, l.entered_at, l.days, l.limit_days, coalesce(l.days >= l.limit_days, false) from l
$$;
revoke all on function public.deal_stage_age() from public, anon;
grant execute on function public.deal_stage_age() to authenticated, service_role;

-- 2. deal log ----------------------------------------------------------------------------------------------------------
create table if not exists public.deal_log (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references public.deals (id) on delete cascade,
  kind text not null check (kind in ('stage', 'agreement', 'lender_pack_download', 'lender_pack_sent', 'stuck_alert')),
  note text not null,
  from_stage text,
  to_stage text,
  message_id uuid references public.messages (id) on delete set null,
  lender_id uuid references public.lenders (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists deal_log_deal_idx on public.deal_log (deal_id, created_at desc);
alter table public.deal_log enable row level security;
drop policy if exists deal_log_admin_read on public.deal_log;
create policy deal_log_admin_read on public.deal_log for select to authenticated using ((select is_admin()));
revoke all on public.deal_log from anon, authenticated;
grant select on public.deal_log to authenticated;
grant all on public.deal_log to service_role;

create or replace function public.deal_label(p text) returns text
language sql immutable as $$
  select case p when 'signed' then 'Signed' when 'site_check' then 'Site check' when 'finance_submitted' then 'Finance submitted'
    when 'approved' then 'Approved' when 'funded' then 'Funded' when 'delivered' then 'Delivered' when 'cancelled' then 'Cancelled' else p end
$$;

-- every stage move and agreement upload is logged (whoever made it: board, deal page, API)
create or replace function public.deal_log_changes() returns trigger
language plpgsql security definer set search_path = public as $$
declare who uuid := (select id from profiles where id = auth.uid());
begin
  if new.stage is distinct from old.stage then
    insert into deal_log (deal_id, kind, note, from_stage, to_stage, created_by)
    values (new.id, 'stage', deal_label(old.stage::text) || ' → ' || deal_label(new.stage::text), old.stage::text, new.stage::text, who);
  end if;
  if new.agreement_path is distinct from old.agreement_path then
    insert into deal_log (deal_id, kind, note, created_by)
    values (new.id, 'agreement', case when new.agreement_path is null then 'Signed agreement removed'
      else 'Signed agreement uploaded: ' || coalesce(new.agreement_name, 'file') end, who);
  end if;
  return null;
end $$;
revoke all on function public.deal_log_changes() from public, anon, authenticated;

-- 4. signed agreement on the deal (columns before the trigger that reads them) -------------------------------------------
alter table public.deals
  add column if not exists agreement_path text,
  add column if not exists agreement_name text,
  add column if not exists agreement_type text,
  add column if not exists agreement_size int,
  add column if not exists agreement_uploaded_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'deals_agreement_path_check') then
    -- the file lives in deal-docs/<deal id>/…; only PDF, JPG or PNG
    alter table public.deals add constraint deals_agreement_path_check check (agreement_path is null
      or (agreement_path like id::text || '/%' and agreement_path !~ '\.\.' and agreement_type in ('application/pdf', 'image/jpeg', 'image/png')));
  end if;
end $$;
create or replace function public.deal_agreement_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.agreement_path is distinct from old.agreement_path then
    new.agreement_uploaded_at := case when new.agreement_path is null then null else now() end;
    if new.agreement_path is null then new.agreement_name := null; new.agreement_type := null; new.agreement_size := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists deal_agreement_stamp on public.deals;
create trigger deal_agreement_stamp before update on public.deals for each row execute function public.deal_agreement_stamp();
drop trigger if exists deal_log_changes on public.deals;
create trigger deal_log_changes after update on public.deals for each row execute function public.deal_log_changes();

do $$ begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('deal-docs', 'deal-docs', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
    drop policy if exists "deal docs admin read" on storage.objects;
    create policy "deal docs admin read" on storage.objects for select to authenticated
      using (bucket_id = 'deal-docs' and (select public.is_admin()));
    drop policy if exists "deal docs admin insert" on storage.objects;
    create policy "deal docs admin insert" on storage.objects for insert to authenticated
      with check (bucket_id = 'deal-docs' and (select public.is_admin()));
    drop policy if exists "deal docs admin update" on storage.objects;
    create policy "deal docs admin update" on storage.objects for update to authenticated
      using (bucket_id = 'deal-docs' and (select public.is_admin())) with check (bucket_id = 'deal-docs' and (select public.is_admin()));
    drop policy if exists "deal docs admin delete" on storage.objects;
    create policy "deal docs admin delete" on storage.objects for delete to authenticated
      using (bucket_id = 'deal-docs' and (select public.is_admin()));
  end if;
end $$;

-- 5. outbox kinds and the lender email template -----------------------------------------------------------------------
-- Adds our kinds to whatever the check allows now (other migrations may have added theirs).
do $$
declare def text; kinds text[];
begin
  select pg_get_constraintdef(oid) into def from pg_constraint where conrelid = 'public.messages'::regclass and conname = 'messages_kind_check';
  select array_agg(distinct k) into kinds from (
    select (regexp_matches(coalesce(def, ''), '''([a-z_]+)''', 'g'))[1] as k
    union select unnest(array['lead_alert', 'visit_confirm', 'visit_reminder', 'offer', 'webhook', 'lender_pack', 'deal_stuck'])) x;
  alter table public.messages drop constraint if exists messages_kind_check;
  execute format('alter table public.messages add constraint messages_kind_check check (kind = any (%L::text[]))', kinds);
end $$;
create index if not exists messages_deal_idx on public.messages (deal_id);

alter table public.settings
  add column if not exists tpl_lender_pack_email_subject text not null default 'Lender pack: {address} ({product})',
  add column if not exists tpl_lender_pack_email text not null default $t$Hi {lender_contact},

Please find attached the lender pack for {customer} at {address}: {product} from {supplier}.

It includes the site plan, the cost breakdown, the customer's contact details as they gave them to us, and the signed agreement.

Any questions, reply to this email or call us.

{sender}$t$;

-- in-app alerts can point at a deal
alter table public.notifications add column if not exists deal_id uuid references public.deals (id) on delete cascade;

-- 3. stuck-deal alerts ---------------------------------------------------------------------------------------------------
create table if not exists public.deal_stage_alerts (
  deal_id uuid not null references public.deals (id) on delete cascade,
  stage text not null,
  entered_at timestamptz not null,
  days int not null,
  limit_days int not null,
  created_at timestamptz not null default now(),
  primary key (deal_id, stage, entered_at)
);
alter table public.deal_stage_alerts enable row level security;
drop policy if exists deal_stage_alerts_admin on public.deal_stage_alerts;
create policy deal_stage_alerts_admin on public.deal_stage_alerts for select to authenticated using ((select is_admin()));
revoke all on public.deal_stage_alerts from anon, authenticated;
grant select on public.deal_stage_alerts to authenticated;
grant all on public.deal_stage_alerts to service_role;

-- Server only (the notify job). Returns how many deals were newly flagged. Safe to call as often as you like.
create or replace function public.queue_stuck_deal_alerts() returns int
language plpgsql security definer set search_path = public as $$
declare
  r record; a record; n int := 0; addr text; ep text;
begin
  if auth.uid() is not null then raise exception 'server only'; end if;
  for r in
    with fresh as (
      insert into deal_stage_alerts (deal_id, stage, entered_at, days, limit_days)
      select g.deal_id, g.stage, g.entered_at, g.days_in_stage, g.limit_days
      from deal_stage_age() g where g.stuck and g.entered_at is not null
      on conflict do nothing
      returning *)
    select f.*, d.site_id, d.lead_id, d.closer_id, s.address, s.suburb
    from fresh f join deals d on d.id = f.deal_id left join sites s on s.site_id = d.site_id
  loop
    n := n + 1;
    addr := coalesce(nullif(regexp_replace(r.address, ',? Auckland \d{4}$', ''), ''), 'A deal');
    ep := floor(extract(epoch from r.entered_at))::bigint::text;
    insert into deal_log (deal_id, kind, note, to_stage)
    values (r.deal_id, 'stuck_alert', 'Stuck alert: ' || r.days || ' days in ' || deal_label(r.stage) || ' (alert line ' || r.limit_days || ' days)', r.stage);
    for a in select p.id, p.email from profiles p where p.role = 'admin' and p.active loop
      insert into notifications (user_id, kind, title, body, site_id, deal_id)
      values (a.id, 'deal_stuck', 'Deal stuck: ' || addr,
        r.days || ' days in ' || deal_label(r.stage) || ' (alert line ' || r.limit_days || ' days). Open the deal to move it on.',
        r.site_id, r.deal_id);
      -- closer_id stays blank: messages with a closer_id are readable by that closer, and this one is for admins
      insert into messages (event_key, kind, channel, recipient_type, recipient_id, to_address, template, status, deal_id, lead_id, site_id, meta)
      values ('deal_stuck:' || r.deal_id || ':' || r.stage || ':' || ep || ':' || a.id || ':email', 'deal_stuck', 'email', 'admin', a.id,
        a.email, null, 'queued', r.deal_id, r.lead_id, r.site_id,
        jsonb_build_object('stage', r.stage, 'entered_at', r.entered_at, 'days', r.days, 'limit_days', r.limit_days))
      on conflict (event_key) do nothing;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function public.queue_stuck_deal_alerts() from public, anon, authenticated;
grant execute on function public.queue_stuck_deal_alerts() to service_role;
