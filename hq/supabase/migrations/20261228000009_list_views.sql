-- List view, filters and saved views (LIST task).
-- Two small RPCs that the map/list page joins client-side with map_points(), plus a guard on saved_views.
-- Both RPCs are security invoker: they return only what the caller's Row Level Security lets them see.

-- Short address per site, for the list view's address column, the street filter and CSV export.
-- jsonb (not setof) so PostgREST's row cap doesn't truncate 43k sites. ", Auckland 0600" is dropped to keep it small.
create or replace function public.site_addresses() returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(s.site_id, regexp_replace(s.address, ',?\s*Auckland\s*\d{4}\s*$', ''))), '[]'::jsonb)
  from sites s
$$;

-- Per-site lead / visit / signed / knocked facts, only for sites that have any (small payload).
-- [site_id, lead sources text[], leads, visits, signed (bool), knocked (bool)]
--   knocked = the site has any activity recorded by a closer other than a flyer drop or an admin note
--             (knocked, no answer, not interested, landlord pack, no hawkers, lead, visit booked, signed at the door).
--   signed  = a deal that isn't cancelled, or a 'signed' activity.
create or replace function public.site_lead_stats() returns jsonb
language sql stable set search_path = public as $$
  with l as (
    select site_id, array_agg(distinct source::text order by source::text) as sources, count(*)::int as n
    from leads where site_id is not null group by site_id
  ), v as (
    select l.site_id, count(*)::int as n from visits v join leads l on l.id = v.lead_id
    where l.site_id is not null group by l.site_id
  ), d as (
    select site_id from deals where site_id is not null and stage <> 'cancelled'
    union select site_id from activities where type = 'signed'
  ), k as (
    select distinct site_id from activities
    where closer_id is not null and type not in ('flyer_delivered', 'admin_note')
  ), ids as (
    select site_id from l union select site_id from v union select site_id from d union select site_id from k
  )
  select coalesce(jsonb_agg(jsonb_build_array(
    ids.site_id, coalesce(l.sources, '{}'), coalesce(l.n, 0), coalesce(v.n, 0), d.site_id is not null, k.site_id is not null)), '[]'::jsonb)
  from ids
    left join l on l.site_id = ids.site_id left join v on v.site_id = ids.site_id
    left join d on d.site_id = ids.site_id left join k on k.site_id = ids.site_id
$$;

revoke execute on function public.site_addresses() from public, anon;
revoke execute on function public.site_lead_stats() from public, anon;
grant execute on function public.site_addresses() to authenticated;
grant execute on function public.site_lead_stats() to authenticated;

-- saved_views: the update policy lets an owner edit their own view; make sure only an admin can turn
-- sharing on (the insert policy already enforces this for new rows).
create or replace function public.saved_views_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.shared and not old.shared and auth.uid() is not null and not is_admin() then
    raise exception 'only an admin can share a view';
  end if;
  if new.owner is distinct from old.owner and auth.uid() is not null and not is_admin() then
    raise exception 'only an admin can change who owns a view';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists saved_views_guard on public.saved_views;
create trigger saved_views_guard before update on public.saved_views
  for each row execute function public.saved_views_guard();
