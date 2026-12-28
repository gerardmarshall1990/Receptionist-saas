-- Team features: follow-ups (guard + lead aliases), site tags RPC, in-app notifications, duplicate-lead merge.
-- Builds on 20261228000008_team_shared.sql (follow_ups table + RLS, sites.tags).
-- Re-runnable: create ... if not exists / create or replace / drop ... if exists.

-- NZ phone numbers, normalised for matching ------------------------------------------------------------
-- digits only; +64 / 0064 / 64 country prefix -> leading 0; a number typed without its leading 0 gets one.
-- "+64 21 123 4567", "021-123 4567", "0064211234567" and "21 123 4567" all become "0211234567".
-- Fewer than 7 digits = not a phone number (null).
create or replace function public.nz_phone(p text) returns text
language sql immutable parallel safe set search_path = pg_catalog as $$
  select case
    when d is null or length(d) < 7 then null
    when d like '0064%' then '0' || substr(d, 5)
    when d like '64%' and length(d) >= 10 then '0' || substr(d, 3)
    when d like '0%' then d
    else '0' || d end
  from (select nullif(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '') as d) x
$$;
create index if not exists leads_phone_norm_idx on public.leads (public.nz_phone(phone));
create index if not exists leads_open_site_idx on public.leads (site_id) where status not in ('won', 'lost');

-- in-app notifications (no email provider): the closer app shows a badge and a list on "Today" -----------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null default 'info',
  title text not null,
  body text,
  site_id text references public.sites (site_id),
  lead_id uuid references public.leads (id) on delete cascade,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, read_at, created_at desc);
alter table public.notifications enable row level security;
drop policy if exists notifications_read on public.notifications;
create policy notifications_read on public.notifications for select to authenticated
  using ((select is_active_user()) and user_id = (select auth.uid()));
drop policy if exists notifications_update on public.notifications;
create policy notifications_update on public.notifications for update to authenticated
  using ((select is_active_user()) and user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- merged leads: the id a duplicate would have had -> the open lead it was merged into ---------------------
-- Lets an offline visit / follow-up made against the dropped id land on the kept lead, and makes a retried
-- offline save a no-op instead of a second merge.
create table if not exists public.lead_merges (
  dropped_id uuid primary key,
  kept_id uuid not null references public.leads (id) on delete cascade,
  matched_on text not null check (matched_on in ('site', 'phone')),
  source public.lead_source,
  name text, phone text, email text, best_time text, notes text, site_id text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists lead_merges_kept_idx on public.lead_merges (kept_id);
create index if not exists lead_merges_site_idx on public.lead_merges (site_id, created_at);
alter table public.lead_merges enable row level security;
drop policy if exists lead_merges_read on public.lead_merges;
create policy lead_merges_read on public.lead_merges for select to authenticated
  using ((select is_admin()) or (select is_active_user()) and (created_by = (select auth.uid()) or kept_id in (select id from leads)));
revoke all on public.lead_merges from anon, authenticated;
grant select on public.lead_merges to authenticated;

create or replace function public.kept_lead(lid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select kept_id from lead_merges where dropped_id = lid), lid)
$$;

-- follow-ups: closers can't reassign or move a follow-up; ids of merged leads resolve to the kept lead ----
alter table public.follow_ups add column if not exists notes text;
alter table public.follow_ups add column if not exists kind text not null default 'task';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'follow_ups_kind_check') then
    alter table public.follow_ups add constraint follow_ups_kind_check check (kind in ('task', 'duplicate_lead'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'follow_ups_title_len') then
    alter table public.follow_ups add constraint follow_ups_title_len check (length(title) <= 200);
  end if;
end $$;
create index if not exists follow_ups_lead_idx on public.follow_ups (lead_id);
create index if not exists follow_ups_open_idx on public.follow_ups (due_at) where done_at is null;

create or replace function public.guard_follow_up() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.lead_id is not null then new.lead_id := kept_lead(new.lead_id); end if;
  new.title := trim(new.title);
  -- no signed-in user = SQL editor / service role; hq.internal = our own security-definer code
  if auth.uid() is null or current_setting('hq.internal', true) = 'on' or is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.kind := 'task';
  elsif (new.assigned_to, new.site_id, new.lead_id, new.created_by, new.kind)
        is distinct from (old.assigned_to, old.site_id, old.lead_id, old.created_by, old.kind) then
    raise exception 'closers can only change a follow-up''s title, notes, due time and done state';
  end if;
  return new;
end $$;
drop trigger if exists guard_follow_up on public.follow_ups;
create trigger guard_follow_up before insert or update on public.follow_ups
  for each row execute function public.guard_follow_up();
revoke all on public.follow_ups from anon;

-- visits booked offline against a lead that was merged land on the kept lead
create or replace function public.visit_lead_alias() returns trigger
language plpgsql set search_path = public as $$
begin
  new.lead_id := kept_lead(new.lead_id);
  return new;
end $$;
drop trigger if exists visit_lead_alias on public.visits;
create trigger visit_lead_alias before insert on public.visits for each row execute function public.visit_lead_alias();

-- site tags ----------------------------------------------------------------------------------------------
-- Admins on any site, active closers on sites in their patch. Tags are trimmed, lower-cased, inner spaces
-- collapsed, blanks dropped and duplicates removed (first spelling kept in order). Limits are validation
-- only: at most 20 tags, 40 characters each. Every change is logged as a note in the site's activity.
create or replace function public.set_site_tags(sid text, tags text[]) returns text[]
language plpgsql security definer set search_path = public as $$
declare
  clean text[];
  prev text[];
  added text[];
  removed text[];
begin
  if not can_access_site(sid) then raise exception 'not allowed: this site isn''t in your patch'; end if;
  select s.tags into prev from sites s where s.site_id = sid for update;
  if not found then raise exception 'unknown site'; end if;
  select coalesce(array_agg(t order by o), '{}') into clean from (
    select t, min(o) as o from (
      select lower(regexp_replace(trim(x), '\s+', ' ', 'g')) as t, o from unnest(coalesce($2, '{}'::text[])) with ordinality u(x, o)) y
    where t <> '' group by t) z;
  if exists (select 1 from unnest(clean) t where length(t) > 40) then raise exception 'a tag can be at most 40 characters'; end if;
  if cardinality(clean) > 20 then raise exception 'a site can have at most 20 tags'; end if;
  if clean = coalesce(prev, '{}') then return clean; end if;
  perform set_config('hq.internal', 'on', true);
  update sites set tags = clean where site_id = sid;
  perform set_config('hq.internal', 'off', true);
  added := array(select t from unnest(clean) with ordinality u(t, o) where t <> all (coalesce(prev, '{}')) order by o);
  removed := array(select t from unnest(coalesce(prev, '{}')) with ordinality u(t, o) where t <> all (clean) order by o);
  if cardinality(added) + cardinality(removed) > 0 then
    insert into activities (site_id, closer_id, type, note)
    values (sid, auth.uid(), 'admin_note', concat_ws('; ',
      case when cardinality(added) > 0 then 'Tags added: ' || array_to_string(added, ', ') end,
      case when cardinality(removed) > 0 then 'Tags removed: ' || array_to_string(removed, ', ') end));
  end if;
  return clean;
end $$;
revoke execute on function public.set_site_tags(text, text[]) from public, anon;
grant execute on function public.set_site_tags(text, text[]) to authenticated;

-- duplicate leads ----------------------------------------------------------------------------------------
-- Rule: one open lead per enquiry. A new lead (QR page, door screen, admin, or any other insert) that matches
-- an OPEN lead (status not won/lost) on the same site, or with the same phone number (NZ-normalised), is
-- MERGED into it: the new details are appended to the open lead's notes (blank contact fields are filled in,
-- the status moves forward if the new one is further along), no second lead row is created, the merge is
-- logged in the site's activity, and the open lead's closer gets an in-app notification plus a follow-up due
-- now ("Duplicate lead: ..."). With no closer on the lead, active admins get the notification instead.
-- The closer who captured the duplicate themselves isn't notified about their own save.
create or replace function public.merge_duplicate_lead() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k leads%rowtype;
  ph text := nz_phone(new.phone);
  how text;
  closer uuid;
  site text;
  addr text;
  line text;
  me uuid := auth.uid();
begin
  -- a retried offline save: the row exists (ON CONFLICT handles it) or was already merged (drop it again)
  if exists (select 1 from leads where id = new.id) then return new; end if;
  if exists (select 1 from lead_merges where dropped_id = new.id) then return null; end if;
  -- same permission as the leads_insert policy, which a merged (skipped) row would otherwise never meet
  if me is not null and not is_admin() and not (is_active_user() and new.site_id is not null
      and can_access_site(new.site_id) and (new.assigned_closer is null or new.assigned_closer = me)) then
    raise exception 'new row violates row-level security policy for table "leads"';
  end if;
  select * into k from leads l
  where l.status not in ('won', 'lost')
    and ((new.site_id is not null and l.site_id = new.site_id) or (ph is not null and nz_phone(l.phone) = ph))
  order by (new.site_id is not null and l.site_id = new.site_id) desc, l.created_at desc
  limit 1 for update;
  if not found then return new; end if;

  how := case when new.site_id is not null and k.site_id = new.site_id then 'site' else 'phone' end;
  site := coalesce(k.site_id, new.site_id);
  select address into addr from sites where site_id = coalesce(new.site_id, k.site_id);
  line := '[' || to_char(now() at time zone 'Pacific/Auckland', 'DD Mon YYYY HH24:MI') || '] Duplicate '
    || case new.source when 'qr' then 'QR page' when 'door' then 'door' when 'ad' then 'ad'
         when 'referral' then 'referral' else 'property manager' end
    || ' enquiry (same ' || case how when 'site' then 'address' else 'phone number' end || '): '
    || concat_ws(', ', nullif(trim(new.name), ''), nullif(trim(new.phone), ''), nullif(trim(new.email), ''),
                 'best time ' || nullif(trim(new.best_time), ''))
    || coalesce('. Note: ' || nullif(trim(new.notes), ''), '')
    || case when new.site_id is not null and k.site_id is not null and new.site_id <> k.site_id
         then '. About a different address: ' || coalesce(addr, new.site_id) || ' (site ' || new.site_id || ')' else '' end;

  perform set_config('hq.internal', 'on', true);
  update leads set
    notes = concat_ws(E'\n', nullif(k.notes, ''), line),
    name = coalesce(nullif(trim(k.name), ''), new.name),
    phone = coalesce(nullif(trim(k.phone), ''), new.phone),
    email = coalesce(nullif(trim(k.email), ''), new.email),
    best_time = coalesce(nullif(trim(k.best_time), ''), new.best_time),
    site_id = coalesce(k.site_id, new.site_id),
    status = case when new.status <> 'lost' and new.status > k.status then new.status else k.status end,
    assigned_closer = coalesce(k.assigned_closer, new.assigned_closer),
    first_contact_at = coalesce(k.first_contact_at, new.first_contact_at)
  where id = k.id;
  if k.site_id is null and new.site_id is not null then update sites set has_lead = true where site_id = new.site_id; end if;

  insert into lead_merges (dropped_id, kept_id, matched_on, source, name, phone, email, best_time, notes, site_id, created_by)
  values (new.id, k.id, how, new.source, new.name, new.phone, new.email, new.best_time, new.notes, new.site_id, me);

  if site is not null then
    insert into activities (site_id, closer_id, type, note)
    values (site, me, 'admin_note', 'Duplicate lead merged into the open lead: ' || substr(line, position('] ' in line) + 2));
  end if;

  closer := coalesce(k.assigned_closer, new.assigned_closer);
  select address into addr from sites where site_id = site;
  if closer is not null and closer is distinct from me then
    insert into notifications (user_id, kind, title, body, site_id, lead_id)
    values (closer, 'duplicate_lead', 'Duplicate lead: ' || coalesce(regexp_replace(addr, ',? Auckland \d{4}$', ''), k.name, new.name, 'no address'),
            line, site, k.id);
    insert into follow_ups (site_id, lead_id, title, due_at, assigned_to, created_by, kind)
    values (site, k.id, left('Duplicate lead: ' || coalesce(nullif(trim(new.name), ''), 'homeowner')
              || coalesce(' ' || nullif(trim(new.phone), ''), '')
              || coalesce(' at ' || regexp_replace(addr, ',? Auckland \d{4}$', ''), ''), 200),
            now(), closer, me, 'duplicate_lead');
  elsif closer is null then
    insert into notifications (user_id, kind, title, body, site_id, lead_id)
    select p.id, 'duplicate_lead', 'Duplicate lead (no closer): ' || coalesce(regexp_replace(addr, ',? Auckland \d{4}$', ''), k.name, new.name, 'no address'),
           line, site, k.id
    from profiles p where p.role = 'admin' and p.active and p.id is distinct from me;
  end if;
  perform set_config('hq.internal', 'off', true);
  return null;  -- keep one lead
end $$;
drop trigger if exists lead_dedupe on public.leads;
create trigger lead_dedupe before insert on public.leads for each row execute function public.merge_duplicate_lead();

-- public QR form: the per-site daily limits also count enquiries that were merged into an open lead
create or replace function public.public_submit_lead(sid text, p_name text, p_phone text, p_best_time text default null,
                                                     p_email text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s sites%rowtype;
  closer uuid;
  lid uuid;
begin
  p_name := left(trim(coalesce(p_name, '')), 120);
  p_phone := left(trim(coalesce(p_phone, '')), 40);
  if p_name = '' or length(regexp_replace(p_phone, '\D', '', 'g')) < 7 then
    raise exception 'name and a phone number are required';
  end if;
  select * into s from sites where site_id = sid;
  if not found then raise exception 'unknown site'; end if;
  -- one lead per site per phone a day, at most 3 QR enquiries a site a day (merged ones included)
  if exists (select 1 from leads where site_id = sid and source = 'qr' and nz_phone(phone) = nz_phone(p_phone)
             and created_at > now() - interval '1 day')
     or exists (select 1 from lead_merges where site_id = sid and source = 'qr' and nz_phone(phone) = nz_phone(p_phone)
             and created_at > now() - interval '1 day') then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if (select count(*) from leads where site_id = sid and source = 'qr' and created_at > now() - interval '1 day')
     + (select count(*) from lead_merges where site_id = sid and source = 'qr' and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many requests for this address today';
  end if;
  closer := coalesce((select t.closer_id from territories t where t.id = s.territory_id), s.assigned_closer);
  lid := gen_random_uuid();
  insert into leads (id, site_id, source, name, phone, email, best_time, assigned_closer)
  values (lid, sid, 'qr', p_name, p_phone, nullif(left(trim(coalesce(p_email, '')), 200), ''),
          nullif(left(trim(coalesce(p_best_time, '')), 120), ''), closer);
  insert into activities (site_id, closer_id, type, note)
  values (sid, null, 'lead', 'QR offer page: ' || p_name || coalesce(', best time ' || nullif(trim(p_best_time), ''), ''));
  return jsonb_build_object('ok', true, 'lead_id', kept_lead(lid));
end $$;
revoke execute on function public.public_submit_lead(text, text, text, text, text) from public;
grant execute on function public.public_submit_lead(text, text, text, text, text) to anon, authenticated;
revoke execute on function public.kept_lead(uuid) from public, anon;
grant execute on function public.kept_lead(uuid) to authenticated;
