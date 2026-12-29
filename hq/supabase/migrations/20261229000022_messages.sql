-- Day-to-day improvements: speed-to-lead alerts, visit confirmations and reminders, "Send my offer", not-interested
-- reasons and the cooling-off period on signed deals. Re-runnable: add column if not exists / create or replace /
-- drop ... if exists / on conflict.
--
-- Messages (the outbox): database triggers on leads and visits queue one row per message (event + channel +
-- recipient, unique event_key, so a retried save never sends twice) and poke the app through pg_net; pg_cron also
-- calls the app every minute as a sweep (retries, and visit reminders that are due). The app (lib/messagesServer.ts,
-- /api/notify/run) renders each message from the Settings templates and sends it through ClickSend (SMS) or Resend
-- (email), or stores it as a preview when MESSAGES_LIVE isn't on. Every message, sent or not, stays in public.messages.
-- Homeowners are only messaged on a contact detail they gave on their lead (a mobile number for texts, an email
-- address for emails); "Send my offer" also needs the closer's "homeowner agreed to receive this" tick.

-- settings ----------------------------------------------------------------------------------------------------------
alter table public.settings
  add column if not exists visit_reminder_hours int not null default 24 check (visit_reminder_hours between 1 and 168),
  add column if not exists offer_link_days int not null default 30 check (offer_link_days between 1 and 365),
  add column if not exists alphacall_webhook_url text not null default '' check (alphacall_webhook_url = '' or alphacall_webhook_url ~ '^https://'),
  add column if not exists cooling_off_working_days int not null default 5 check (cooling_off_working_days between 0 and 30);
alter table public.settings
  add column if not exists tpl_lead_alert_sms text not null default $t$New {source} lead: {name}, {address}. Ph {phone}. Best time: {best_time}. {link}$t$,
  add column if not exists tpl_lead_alert_email_subject text not null default $t$New lead: {name}, {address}$t$,
  add column if not exists tpl_lead_alert_email text not null default $t$New {source} lead.

Name: {name}
Address: {address}
Phone: {phone}
Email: {email}
Best time: {best_time}

Open the lead: {link}$t$,
  add column if not exists tpl_visit_confirm_sms text not null default $t$Hi {name}, your visit is booked for {date} at {time} at {address}. {closer_first} will see you; mobile {closer_mobile}. {sender}$t$,
  add column if not exists tpl_visit_confirm_email_subject text not null default $t$Your visit on {date} at {time}$t$,
  add column if not exists tpl_visit_confirm_email text not null default $t$Hi {name},

Thanks for booking a visit about a granny flat at {address}.

When: {date} at {time}
Who: {closer_first}, mobile {closer_mobile}

Need to change the time? Call or text {closer_first} on {closer_mobile}.

{sender}$t$,
  add column if not exists tpl_visit_reminder_sms text not null default $t$Reminder: {closer_first} visits you {date} at {time} at {address}. To change it call {closer_mobile}. {sender}$t$,
  add column if not exists tpl_visit_reminder_email_subject text not null default $t$Reminder: your visit {date} at {time}$t$,
  add column if not exists tpl_visit_reminder_email text not null default $t$Hi {name},

A reminder that {closer_first} is visiting you on {date} at {time} at {address}.

Need to change the time? Call or text {closer_first} on {closer_mobile}.

{sender}$t$,
  add column if not exists tpl_offer_sms text not null default $t$Hi {name}, here's your granny flat offer for {address}: {qr_link} PDF: {offer_link} Questions? {closer_first} {closer_mobile}. {sender}. Reply STOP to opt out$t$,
  add column if not exists tpl_offer_email_subject text not null default $t$Your granny flat offer for {address}$t$,
  add column if not exists tpl_offer_email text not null default $t$Hi {name},

As promised, here's your granny flat offer for {address}.

See it online: {qr_link}
Download the PDF: {offer_link} (link works for {link_days} days)

Any questions, call or text {closer_first} on {closer_mobile}.

{sender}

Don't want emails from us? Reply STOP and we won't email you again.$t$;

-- the outbox ----------------------------------------------------------------------------------------------------------
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,                       -- e.g. lead_alert:<lead>:<profile>:sms, visit_reminder:<visit>:<epoch>:email
  kind text not null check (kind in ('lead_alert', 'visit_confirm', 'visit_reminder', 'offer', 'webhook')),
  channel text not null check (channel in ('sms', 'email', 'webhook')),
  recipient_type text not null check (recipient_type in ('closer', 'admin', 'homeowner', 'lender', 'webhook')),
  recipient_id uuid references public.profiles (id) on delete set null,   -- staff recipient
  to_address text,                                      -- mobile / email / webhook URL as it was when queued
  template text,                                        -- Settings column the text came from
  subject text,
  body text,                                            -- rendered text (SMS, email text part, webhook JSON)
  html text,                                            -- rendered email
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'preview', 'skipped', 'cancelled')),
  send_after timestamptz not null default now(),
  attempts int not null default 0,
  provider text,
  provider_id text,
  error text,                                           -- why it failed, was skipped or cancelled
  lead_id uuid references public.leads (id) on delete set null,
  visit_id uuid references public.visits (id) on delete set null,
  deal_id uuid references public.deals (id) on delete set null,
  site_id text references public.sites (site_id) on delete set null,
  closer_id uuid references public.profiles (id) on delete set null,      -- the closer it concerns (their lead / visit / offer)
  meta jsonb not null default '{}',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists messages_due_idx on public.messages (send_after) where status = 'queued';
create index if not exists messages_created_idx on public.messages (created_at desc);
create index if not exists messages_lead_idx on public.messages (lead_id);
create index if not exists messages_visit_idx on public.messages (visit_id);
create index if not exists messages_site_idx on public.messages (site_id);
alter table public.messages enable row level security;
drop policy if exists messages_read on public.messages;
create policy messages_read on public.messages for select to authenticated
  using ((select is_admin()) or (select is_active_user()) and closer_id = (select auth.uid()));
revoke all on public.messages from anon, authenticated;
grant select on public.messages to authenticated;
grant all on public.messages to service_role;

create or replace function public.touch_message() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists message_touch on public.messages;
create trigger message_touch before update on public.messages for each row execute function public.touch_message();

-- NZ mobile (02x): only these get texts
create or replace function public.nz_mobile(p text) returns boolean
language sql immutable parallel safe set search_path = public as $$
  select coalesce(nz_phone(p) ~ '^02[0-9]{6,9}$', false)
$$;

-- ask the app to send now (once per transaction). Skipped where pg_net / Vault aren't there (local, tests).
create or replace function public.hq_notify_poke() returns void
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('hq.notify_poked', true) = 'on' then return; end if;
  perform set_config('hq.notify_poked', 'on', true);
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null or to_regclass('vault.decrypted_secrets') is null then return; end if;
  execute $q$
    select net.http_post(
      url := 'https://plus-one-hq.vercel.app/api/notify/run',
      headers := jsonb_build_object('content-type', 'application/json',
        'x-cron-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'hq_cron_secret'), '')),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000)$q$;
exception when others then
  raise warning 'hq_notify_poke: %', sqlerrm;   -- never block a lead or visit save; the minute sweep sends it
end $$;
revoke execute on function public.hq_notify_poke() from public, anon, authenticated;

create or replace function public.queue_message(p_key text, p_kind text, p_channel text, p_rtype text, p_recipient uuid,
  p_to text, p_template text, p_status text, p_error text, p_send_after timestamptz, p_lead uuid, p_visit uuid, p_site text,
  p_closer uuid, p_meta jsonb default '{}') returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into messages (event_key, kind, channel, recipient_type, recipient_id, to_address, template, status, error, send_after,
                        lead_id, visit_id, site_id, closer_id, meta, created_by)
  values (p_key, p_kind, p_channel, p_rtype, p_recipient, p_to, p_template, p_status, p_error, coalesce(p_send_after, now()),
          p_lead, p_visit, p_site, p_closer, coalesce(p_meta, '{}'), auth.uid())
  on conflict (event_key) do nothing;
  get diagnostics n = row_count;
  return n > 0 and p_status = 'queued' and coalesce(p_send_after, now()) <= now();
end $$;
revoke execute on function public.queue_message(text, text, text, text, uuid, text, text, text, text, timestamptz, uuid, uuid, text, uuid, jsonb) from public, anon, authenticated;

-- 1. speed to lead ----------------------------------------------------------------------------------------------------
-- A new lead (QR page, door, admin): text + email its closer (or every active admin when it has no active closer).
-- A lead given to a different closer later alerts that closer too. A QR lead also calls the AlphaCall webhook when its
-- URL is set in Settings. A duplicate merged into an open lead (migration 10) is not a new lead: no alert.
create or replace function public.queue_lead_messages() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  st settings%rowtype;
  r record;
  poke boolean := false;
  closer_ok boolean;
begin
  select * into st from settings where id = 1;
  closer_ok := new.assigned_closer is not null and exists (select 1 from profiles where id = new.assigned_closer and active);
  if tg_op = 'UPDATE' and not closer_ok then return new; end if;   -- unassigned later: nobody new to tell
  for r in
    select p.id, p.role::text as role, p.phone, p.email, p.name from profiles p
    where p.active and (closer_ok and p.id = new.assigned_closer or not closer_ok and p.role = 'admin')
  loop
    if trim(st.tpl_lead_alert_sms) <> '' then
      poke := queue_message('lead_alert:' || new.id || ':' || r.id || ':sms', 'lead_alert', 'sms',
        case when r.role = 'admin' and not closer_ok then 'admin' else 'closer' end, r.id,
        case when nz_mobile(r.phone) then r.phone end, 'tpl_lead_alert_sms',
        case when nz_mobile(r.phone) then 'queued' else 'skipped' end,
        case when nz_mobile(r.phone) then null else 'No mobile number for ' || coalesce(nullif(r.name, ''), 'this person') || ' (add it on the Team page)' end,
        now(), new.id, null, new.site_id, new.assigned_closer, jsonb_build_object('event', tg_op)) or poke;
    end if;
    if trim(st.tpl_lead_alert_email) <> '' then
      poke := queue_message('lead_alert:' || new.id || ':' || r.id || ':email', 'lead_alert', 'email',
        case when r.role = 'admin' and not closer_ok then 'admin' else 'closer' end, r.id,
        r.email, 'tpl_lead_alert_email', 'queued', null, now(), new.id, null, new.site_id, new.assigned_closer,
        jsonb_build_object('event', tg_op)) or poke;
    end if;
  end loop;
  if tg_op = 'INSERT' and new.source = 'qr' and trim(st.alphacall_webhook_url) <> '' then
    poke := queue_message('webhook:alphacall:' || new.id, 'webhook', 'webhook', 'webhook', null, trim(st.alphacall_webhook_url),
      null, 'queued', null, now(), new.id, null, new.site_id, new.assigned_closer) or poke;
  end if;
  if poke then perform hq_notify_poke(); end if;
  return new;
end $$;
drop trigger if exists lead_messages on public.leads;
create trigger lead_messages after insert on public.leads for each row execute function public.queue_lead_messages();
drop trigger if exists lead_messages_assigned on public.leads;
create trigger lead_messages_assigned after update of assigned_closer on public.leads
  for each row when (new.assigned_closer is distinct from old.assigned_closer and new.assigned_closer is not null)
  execute function public.queue_lead_messages();

-- 2. visit confirmations and reminders -----------------------------------------------------------------------------------
-- Booked (or moved to a new time): a confirmation now and a reminder visit_reminder_hours before, by text when the lead
-- has a mobile number and by email when it has an email address. Moving a visit cancels the queued messages for the old
-- time; giving it an outcome or deleting it cancels its queued reminder. Past visits (logged afterwards) get nothing.
create or replace function public.queue_visit_messages() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  st settings%rowtype;
  l leads%rowtype;
  ep text;
  rem timestamptz;
  poke boolean := false;
  ch text;
  ok boolean;
  addr text;
begin
  if tg_op = 'UPDATE' and new.outcome is not null and old.outcome is null then
    update messages set status = 'cancelled', error = 'Visit has an outcome: ' || new.outcome
    where visit_id = new.id and status = 'queued' and kind = 'visit_reminder';
  end if;
  if tg_op = 'UPDATE' and new.scheduled_at is not distinct from old.scheduled_at then return new; end if;
  if tg_op = 'UPDATE' then
    update messages set status = 'cancelled',
      error = 'Visit moved to ' || to_char(new.scheduled_at at time zone 'Pacific/Auckland', 'Dy DD Mon HH24:MI')
    where visit_id = new.id and status = 'queued' and kind in ('visit_confirm', 'visit_reminder');
  end if;
  if new.scheduled_at <= now() or new.outcome is not null then return new; end if;
  select * into st from settings where id = 1;
  select * into l from leads where id = new.lead_id;
  if not found then return new; end if;
  ep := floor(extract(epoch from new.scheduled_at))::bigint::text;
  rem := new.scheduled_at - make_interval(hours => st.visit_reminder_hours);
  foreach ch in array array['sms', 'email'] loop
    ok := case ch when 'sms' then nz_mobile(l.phone) else coalesce(trim(l.email) ~ '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$', false) end;
    continue when not ok;                                -- only on a contact detail the homeowner gave
    addr := case ch when 'sms' then trim(l.phone) else trim(l.email) end;
    if trim(case ch when 'sms' then st.tpl_visit_confirm_sms else st.tpl_visit_confirm_email end) <> '' then
      poke := queue_message('visit_confirm:' || new.id || ':' || ep || ':' || ch, 'visit_confirm', ch, 'homeowner', null, addr,
        'tpl_visit_confirm_' || case ch when 'sms' then 'sms' else 'email' end, 'queued', null, now(),
        l.id, new.id, l.site_id, new.closer_id, jsonb_build_object('scheduled_at', new.scheduled_at)) or poke;
    end if;
    if trim(case ch when 'sms' then st.tpl_visit_reminder_sms else st.tpl_visit_reminder_email end) <> '' then
      perform queue_message('visit_reminder:' || new.id || ':' || ep || ':' || ch, 'visit_reminder', ch, 'homeowner', null, addr,
        'tpl_visit_reminder_' || case ch when 'sms' then 'sms' else 'email' end,
        case when rem > now() then 'queued' else 'skipped' end,
        case when rem > now() then null else 'Booked less than ' || st.visit_reminder_hours || ' h ahead: the confirmation covers it' end,
        rem, l.id, new.id, l.site_id, new.closer_id, jsonb_build_object('scheduled_at', new.scheduled_at));
    end if;
  end loop;
  if poke then perform hq_notify_poke(); end if;
  return new;
end $$;
drop trigger if exists visit_messages on public.visits;
create trigger visit_messages after insert or update of scheduled_at, outcome on public.visits
  for each row execute function public.queue_visit_messages();

create or replace function public.cancel_visit_messages() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update messages set status = 'cancelled', error = 'Visit deleted' where visit_id = old.id and status = 'queued';
  return old;
end $$;
drop trigger if exists visit_messages_delete on public.visits;
create trigger visit_messages_delete before delete on public.visits for each row execute function public.cancel_visit_messages();

-- the app claims due messages (server only). A row stuck in 'sending' for 10 minutes (a crashed run) is due again.
create or replace function public.claim_messages(p_limit int default 50, p_ids uuid[] default null) returns setof public.messages
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then raise exception 'server only'; end if;
  update messages set status = 'queued', error = 'Retried after an interrupted send'
  where status = 'sending' and updated_at < now() - interval '10 minutes';
  return query
  update messages m set status = 'sending', attempts = m.attempts + 1
  where m.id in (select id from messages where status = 'queued' and send_after <= now()
                   and (p_ids is null or id = any (p_ids))
                 order by send_after limit greatest(1, least(p_limit, 200)) for update skip locked)
  returning m.*;
end $$;
revoke execute on function public.claim_messages(int, uuid[]) from public, anon, authenticated;
grant execute on function public.claim_messages(int, uuid[]) to service_role;
revoke execute on function public.queue_message(text, text, text, text, uuid, text, text, text, text, timestamptz, uuid, uuid, text, uuid, jsonb) from service_role;
grant execute on function public.queue_message(text, text, text, text, uuid, text, text, text, text, timestamptz, uuid, uuid, text, uuid, jsonb) to service_role;
grant execute on function public.hq_notify_poke() to service_role;

-- 3. not-interested reasons --------------------------------------------------------------------------------------------
alter table public.activities add column if not exists reason text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'activities_reason_check') then
    alter table public.activities add constraint activities_reason_check
      check (reason is null or reason in ('price', 'no_space', 'renting', 'timing', 'partner_no', 'other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'activities_reason_type') then
    alter table public.activities add constraint activities_reason_type check (reason is null or type::text = 'not_interested');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'activities_reason_other_note') then
    alter table public.activities add constraint activities_reason_other_note check (reason is distinct from 'other' or nullif(trim(note), '') is not null);
  end if;
end $$;

-- dashboard: not-interested outcomes by reason, suburb and closer in a period (admins)
create or replace function public.not_interested_breakdown(p_from timestamptz, p_to timestamptz)
returns table (reason text, suburb text, closer_id uuid, n int)
language sql stable security definer set search_path = public as $$
  select coalesce(a.reason, 'none'), coalesce(nullif(s.suburb, ''), '—'), a.closer_id, count(*)::int
  from activities a join sites s using (site_id)
  where (auth.uid() is null or is_admin()) and a.type::text = 'not_interested'
    and coalesce(a.recorded_at, a.created_at) >= p_from and coalesce(a.recorded_at, a.created_at) < p_to
  group by 1, 2, 3
$$;
revoke execute on function public.not_interested_breakdown(timestamptz, timestamptz) from public, anon;
grant execute on function public.not_interested_breakdown(timestamptz, timestamptz) to authenticated, service_role;

-- 4. cooling-off -------------------------------------------------------------------------------------------------------
-- Public holidays observed in Auckland (lib/holidays.ts generates the same list; tests check they match).
create table if not exists public.public_holidays (
  day date primary key,
  name text not null
);
alter table public.public_holidays enable row level security;
drop policy if exists public_holidays_read on public.public_holidays;
create policy public_holidays_read on public.public_holidays for select to authenticated using (true);
revoke all on public.public_holidays from anon, authenticated;
grant select on public.public_holidays to authenticated;
grant all on public.public_holidays to service_role;
insert into public.public_holidays (day, name) values
  ('2025-01-01', 'New Year''s Day'),
  ('2025-01-02', 'Day after New Year''s Day'),
  ('2025-01-27', 'Auckland Anniversary Day'),
  ('2025-02-06', 'Waitangi Day'),
  ('2025-04-18', 'Good Friday'),
  ('2025-04-21', 'Easter Monday'),
  ('2025-04-25', 'Anzac Day'),
  ('2025-06-02', 'King''s Birthday'),
  ('2025-06-20', 'Matariki'),
  ('2025-10-27', 'Labour Day'),
  ('2025-12-25', 'Christmas Day'),
  ('2025-12-26', 'Boxing Day'),
  ('2026-01-01', 'New Year''s Day'),
  ('2026-01-02', 'Day after New Year''s Day'),
  ('2026-01-26', 'Auckland Anniversary Day'),
  ('2026-02-06', 'Waitangi Day'),
  ('2026-04-03', 'Good Friday'),
  ('2026-04-06', 'Easter Monday'),
  ('2026-04-27', 'Anzac Day (observed)'),
  ('2026-06-01', 'King''s Birthday'),
  ('2026-07-10', 'Matariki'),
  ('2026-10-26', 'Labour Day'),
  ('2026-12-25', 'Christmas Day'),
  ('2026-12-28', 'Boxing Day (observed)'),
  ('2027-01-01', 'New Year''s Day'),
  ('2027-01-04', 'Day after New Year''s Day (observed)'),
  ('2027-02-01', 'Auckland Anniversary Day'),
  ('2027-02-08', 'Waitangi Day (observed)'),
  ('2027-03-26', 'Good Friday'),
  ('2027-03-29', 'Easter Monday'),
  ('2027-04-26', 'Anzac Day (observed)'),
  ('2027-06-07', 'King''s Birthday'),
  ('2027-06-25', 'Matariki'),
  ('2027-10-25', 'Labour Day'),
  ('2027-12-27', 'Christmas Day (observed)'),
  ('2027-12-28', 'Boxing Day (observed)'),
  ('2028-01-03', 'New Year''s Day (observed)'),
  ('2028-01-04', 'Day after New Year''s Day (observed)'),
  ('2028-01-31', 'Auckland Anniversary Day'),
  ('2028-02-07', 'Waitangi Day (observed)'),
  ('2028-04-14', 'Good Friday'),
  ('2028-04-17', 'Easter Monday'),
  ('2028-04-25', 'Anzac Day'),
  ('2028-06-05', 'King''s Birthday'),
  ('2028-07-14', 'Matariki'),
  ('2028-10-23', 'Labour Day'),
  ('2028-12-25', 'Christmas Day'),
  ('2028-12-26', 'Boxing Day'),
  ('2029-01-01', 'New Year''s Day'),
  ('2029-01-02', 'Day after New Year''s Day'),
  ('2029-01-29', 'Auckland Anniversary Day'),
  ('2029-02-06', 'Waitangi Day'),
  ('2029-03-30', 'Good Friday'),
  ('2029-04-02', 'Easter Monday'),
  ('2029-04-25', 'Anzac Day'),
  ('2029-06-04', 'King''s Birthday'),
  ('2029-07-06', 'Matariki'),
  ('2029-10-22', 'Labour Day'),
  ('2029-12-25', 'Christmas Day'),
  ('2029-12-26', 'Boxing Day'),
  ('2030-01-01', 'New Year''s Day'),
  ('2030-01-02', 'Day after New Year''s Day'),
  ('2030-01-28', 'Auckland Anniversary Day'),
  ('2030-02-06', 'Waitangi Day'),
  ('2030-04-19', 'Good Friday'),
  ('2030-04-22', 'Easter Monday'),
  ('2030-04-25', 'Anzac Day'),
  ('2030-06-03', 'King''s Birthday'),
  ('2030-06-21', 'Matariki'),
  ('2030-10-28', 'Labour Day'),
  ('2030-12-25', 'Christmas Day'),
  ('2030-12-26', 'Boxing Day'),
  ('2031-01-01', 'New Year''s Day'),
  ('2031-01-02', 'Day after New Year''s Day'),
  ('2031-01-27', 'Auckland Anniversary Day'),
  ('2031-02-06', 'Waitangi Day'),
  ('2031-04-11', 'Good Friday'),
  ('2031-04-14', 'Easter Monday'),
  ('2031-04-25', 'Anzac Day'),
  ('2031-06-02', 'King''s Birthday'),
  ('2031-07-11', 'Matariki'),
  ('2031-10-27', 'Labour Day'),
  ('2031-12-25', 'Christmas Day'),
  ('2031-12-26', 'Boxing Day'),
  ('2032-01-01', 'New Year''s Day'),
  ('2032-01-02', 'Day after New Year''s Day'),
  ('2032-01-26', 'Auckland Anniversary Day'),
  ('2032-02-06', 'Waitangi Day'),
  ('2032-03-26', 'Good Friday'),
  ('2032-03-29', 'Easter Monday'),
  ('2032-04-26', 'Anzac Day (observed)'),
  ('2032-06-07', 'King''s Birthday'),
  ('2032-07-02', 'Matariki'),
  ('2032-10-25', 'Labour Day'),
  ('2032-12-27', 'Christmas Day (observed)'),
  ('2032-12-28', 'Boxing Day (observed)')
on conflict (day) do update set name = excluded.name;

create or replace function public.nz_working_day(d date) returns boolean
language sql stable set search_path = public as $$
  select extract(isodow from d) < 6 and not exists (select 1 from public_holidays h where h.day = d)
$$;
-- the n-th working day after d (d itself not counted)
create or replace function public.nz_add_working_days(d date, n int) returns date
language plpgsql stable set search_path = public as $$
declare x date := d; left_ int := greatest(coalesce(n, 0), 0);
begin
  while left_ > 0 loop
    x := x + 1;
    if nz_working_day(x) then left_ := left_ - 1; end if;
  end loop;
  return x;
end $$;

alter table public.deals add column if not exists cooling_off_until date;
-- deals signed before this migration
update public.deals set cooling_off_until = nz_add_working_days((signed_at at time zone 'Pacific/Auckland')::date,
  (select cooling_off_working_days from settings where id = 1))
where signed_at is not null and cooling_off_until is null;

-- cooling_off_until = the cooling_off_working_days-th NZ working day after the signing day. Until that day has ended a
-- deal can't move from Signed to any stage except Cancelled (whatever the stages are called later), and can't be
-- created straight into a later stage. Nobody can shorten it: it follows the signing date only.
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
  if new.stage::text not in ('signed', 'cancelled') and (tg_op = 'INSERT' or new.stage is distinct from old.stage)
     and (tg_op = 'INSERT' or old.stage::text = 'signed')
     and new.cooling_off_until is not null and today <= new.cooling_off_until then
    raise exception 'Cooling-off until %: this deal can''t move to % before %. It can be cancelled.',
      to_char(new.cooling_off_until, 'FMDy FMDD Mon YYYY'), replace(new.stage::text, '_', ' '),
      to_char(new.cooling_off_until + 1, 'FMDy FMDD Mon YYYY')
      using errcode = 'P0001', hint = 'Cooling-off: 5 NZ working days after signing (Settings)';
  end if;
  return new;
end $$;
drop trigger if exists deal_cooling_off on public.deals;
create trigger deal_cooling_off before insert or update on public.deals for each row execute function public.deal_cooling_off();

-- 5. scheduler: every minute pg_cron asks the app to send what's due (retries, reminders). Skipped locally.
do $outer$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and exists (select 1 from pg_namespace where nspname = 'vault') then
    create extension if not exists pg_net with schema extensions;
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('hq-notify', '* * * * *', $cmd$
      select net.http_post(
        url := 'https://plus-one-hq.vercel.app/api/notify/run',
        headers := jsonb_build_object('content-type', 'application/json',
          'x-cron-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'hq_cron_secret'), '')),
        body := '{}'::jsonb,
        timeout_milliseconds := 30000)
    $cmd$);
  end if;
end $outer$;
