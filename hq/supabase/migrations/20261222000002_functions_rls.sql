-- Helpers, triggers, RPCs and Row Level Security.

-- helpers ------------------------------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin' and active)
$$;

create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active)
$$;

create or replace function public.my_territory_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select t.id from territories t join profiles p on p.id = t.closer_id
  where t.closer_id = auth.uid() and p.active
$$;

-- A closer's sites: in a territory assigned to them, or assigned to them directly.
create or replace function public.can_access_site(sid text) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (
    select 1 from sites s join profiles p on p.id = auth.uid() and p.active
    where s.site_id = sid
      and (s.assigned_closer = auth.uid() or s.territory_id in (select my_territory_ids())))
$$;

-- profiles: created on sign-up; the very first user becomes admin --------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, name, role)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
          case when exists (select 1 from profiles where role = 'admin') then 'closer'::user_role else 'admin'::user_role end)
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- closers may edit their own name/phone only
create or replace function public.guard_profile() returns trigger
language plpgsql as $$
begin
  -- no signed-in user = SQL editor / service role (anon has no table privileges)
  if auth.uid() is not null and not is_admin() and (new.role is distinct from old.role or new.active is distinct from old.active
      or new.commission_per_sale is distinct from old.commission_per_sale or new.email is distinct from old.email) then
    raise exception 'only an admin can change role, active, email or commission';
  end if;
  return new;
end $$;
create trigger guard_profile before update on public.profiles for each row execute function public.guard_profile();

-- sites: closers may only change status and do_not_knock ------------------------------------------
create or replace function public.guard_site() returns trigger
language plpgsql as $$
begin
  if current_setting('hq.internal', true) = 'on' or auth.uid() is null or is_admin() then return new; end if;
  if (to_jsonb(new) - 'status' - 'do_not_knock' - 'last_activity_at' - 'has_lead')
     is distinct from (to_jsonb(old) - 'status' - 'do_not_knock' - 'last_activity_at' - 'has_lead') then
    raise exception 'closers can only change a site''s status and do-not-knock flag';
  end if;
  return new;
end $$;
create trigger guard_site before update on public.sites for each row execute function public.guard_site();

-- activities: append-only; each one updates its site's status and last activity ---------------------
create or replace function public.activities_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'activities are append-only: % is not allowed', tg_op;
end $$;
create trigger activities_no_update before update or delete on public.activities
  for each row execute function public.activities_append_only();
create trigger activities_no_truncate before truncate on public.activities
  for each statement execute function public.activities_append_only();

create or replace function public.on_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('hq.internal', 'on', true);
  update sites set
    last_activity_at = greatest(coalesce(last_activity_at, '-infinity'), coalesce(new.recorded_at, new.created_at)),
    status = case
      when new.type = 'admin_note' then status
      when new.type = 'flyer_delivered' and status <> 'new' then status   -- a flyer never hides a door outcome
      else new.type::text end,
    do_not_knock = do_not_knock or new.type = 'no_hawkers'
  where site_id = new.site_id;
  perform set_config('hq.internal', 'off', true);
  return new;
end $$;
create trigger on_activity after insert on public.activities for each row execute function public.on_activity();

-- leads: first contact time, site has_lead flag -----------------------------------------------------
create or replace function public.on_lead_change() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.status <> 'new' and old.status = 'new' and new.first_contact_at is null then
    new.first_contact_at := now();
  end if;
  if tg_op = 'UPDATE' and new.assigned_closer is distinct from old.assigned_closer then
    new.assigned_at := now();
  end if;
  return new;
end $$;
create trigger lead_first_contact before update on public.leads for each row execute function public.on_lead_change();

create or replace function public.on_lead_written() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('hq.internal', 'on', true);
  if new.site_id is not null then update sites set has_lead = true where site_id = new.site_id; end if;
  perform set_config('hq.internal', 'off', true);
  return new;
end $$;
create trigger lead_written after insert on public.leads for each row execute function public.on_lead_written();

-- deals: stamp stage dates, default commission ------------------------------------------------------
create or replace function public.on_deal_change() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' and new.closer_commission is null and new.closer_id is not null then
    select commission_per_sale into new.closer_commission from profiles where id = new.closer_id;
  end if;
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then
    case new.stage
      when 'signed' then new.signed_at := coalesce(new.signed_at, now());
      when 'in_finance' then new.in_finance_at := coalesce(new.in_finance_at, now());
      when 'approved' then new.approved_at := coalesce(new.approved_at, now());
      when 'funded' then new.funded_at := coalesce(new.funded_at, now());
      when 'cancelled' then new.cancelled_at := coalesce(new.cancelled_at, now());
    end case;
  end if;
  if new.fee_paid and not coalesce(old.fee_paid, false) then new.fee_paid_at := coalesce(new.fee_paid_at, now()); end if;
  if new.commission_paid and not coalesce(old.commission_paid, false) then
    new.commission_paid_at := coalesce(new.commission_paid_at, now());
  end if;
  return new;
end $$;
create trigger deal_change before insert or update on public.deals for each row execute function public.on_deal_change();

create or replace function public.touch_settings() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger settings_touch before update on public.settings for each row execute function public.touch_settings();

-- RLS ---------------------------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.settings enable row level security;
alter table public.campaigns enable row level security;
alter table public.territories enable row level security;
alter table public.sites enable row level security;
alter table public.site_plans enable row level security;
alter table public.activities enable row level security;
alter table public.leads enable row level security;
alter table public.visits enable row level security;
alter table public.deals enable row level security;
alter table public.mailer_batches enable row level security;
alter table public.jobs enable row level security;

create policy profiles_read on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select is_admin()));
create policy profiles_admin on public.profiles for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));
create policy profiles_self on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy settings_read on public.settings for select to authenticated using ((select is_active_user()));
create policy settings_admin on public.settings for update to authenticated
  using ((select is_admin())) with check ((select is_admin()));

create policy campaigns_read on public.campaigns for select to authenticated using ((select is_active_user()));
create policy campaigns_admin on public.campaigns for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));

create policy territories_read on public.territories for select to authenticated
  using ((select is_admin()) or id in (select my_territory_ids()));
create policy territories_admin on public.territories for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));

create policy sites_read on public.sites for select to authenticated
  using ((select is_admin()) or assigned_closer = (select auth.uid()) and (select is_active_user())
         or territory_id in (select my_territory_ids()));
create policy sites_write on public.sites for update to authenticated
  using ((select is_admin()) or assigned_closer = (select auth.uid()) and (select is_active_user())
         or territory_id in (select my_territory_ids()))
  with check ((select is_admin()) or assigned_closer = (select auth.uid()) and (select is_active_user())
         or territory_id in (select my_territory_ids()));
create policy sites_admin_insert on public.sites for insert to authenticated with check ((select is_admin()));

create policy plans_read on public.site_plans for select to authenticated using (can_access_site(site_id));
create policy plans_admin on public.site_plans for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));

create policy activities_read on public.activities for select to authenticated using (can_access_site(site_id));
create policy activities_insert on public.activities for insert to authenticated
  with check (closer_id = (select auth.uid()) and can_access_site(site_id)
              and (type <> 'admin_note' or (select is_admin())));

create policy leads_read on public.leads for select to authenticated
  using ((select is_admin()) or assigned_closer = (select auth.uid()) and (select is_active_user())
         or site_id is not null and can_access_site(site_id));
create policy leads_insert on public.leads for insert to authenticated
  with check ((select is_admin()) or (select is_active_user()) and site_id is not null and can_access_site(site_id)
              and (assigned_closer is null or assigned_closer = (select auth.uid())));
create policy leads_update on public.leads for update to authenticated
  using ((select is_admin()) or assigned_closer = (select auth.uid()) and (select is_active_user()))
  with check ((select is_admin()) or assigned_closer = (select auth.uid()));
create policy leads_admin_delete on public.leads for delete to authenticated using ((select is_admin()));

create policy visits_read on public.visits for select to authenticated
  using ((select is_admin()) or closer_id = (select auth.uid()) and (select is_active_user()));
create policy visits_write on public.visits for insert to authenticated
  with check ((select is_admin()) or closer_id = (select auth.uid()) and (select is_active_user())
              and lead_id in (select id from leads));            -- leads visible to them (RLS applies)
create policy visits_update on public.visits for update to authenticated
  using ((select is_admin()) or closer_id = (select auth.uid()) and (select is_active_user()))
  with check ((select is_admin()) or closer_id = (select auth.uid()));

create policy deals_read on public.deals for select to authenticated
  using ((select is_admin()) or closer_id = (select auth.uid()) and (select is_active_user()));
create policy deals_admin on public.deals for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));

create policy mailers_admin on public.mailer_batches for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));
create policy jobs_admin on public.jobs for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));

-- anon gets nothing directly; the public offer page goes through two security-definer functions.
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke update, delete on public.activities from authenticated;
