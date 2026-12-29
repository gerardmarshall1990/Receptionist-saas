-- Some source addresses carry the suburb in capitals ("58 Swaffield Road PAPATOETOE 2025", suburb "PAPATOETOE"), so the
-- suburb filter and search showed "PAPATOETOE" next to "Papatoetoe". Suburbs are stored in normal title case: an
-- all-capitals name takes the spelling already used for that suburb, else initcap ("AUCKLAND AIRPORT" -> "Auckland
-- Airport"). The same words in the address are rewritten to match. A trigger keeps future imports the same.

-- the title-case spelling for a suburb; names that already have lower-case letters are kept as they are
create or replace function public.hq_suburb_case(s text) returns text
language sql stable set search_path = public as $$
  select case
    when s is null or s = '' or s <> upper(s) or s !~ '[[:alpha:]]' then s
    else coalesce(
      (select x.suburb from sites x where lower(x.suburb) = lower(s) and x.suburb <> upper(x.suburb) group by x.suburb order by count(*) desc limit 1),
      initcap(lower(s)))
  end
$$;

-- the address with the all-capitals suburb words replaced by the title-case ones (whole words only)
create or replace function public.hq_address_suburb_case(address text, old_suburb text, new_suburb text) returns text
language sql immutable as $$
  select case
    when address is null or old_suburb is null or new_suburb is null or old_suburb = new_suburb then address
    else regexp_replace(address, '(^|[\s,])' || regexp_replace(old_suburb, '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '(?=[\s,]|$)', '\1' || new_suburb, 'g')
  end
$$;

create or replace function public.suburb_case_row() returns trigger
language plpgsql set search_path = public as $$
declare fixed text;
begin
  fixed := hq_suburb_case(new.suburb);
  if fixed is distinct from new.suburb then
    new.address := hq_address_suburb_case(new.address, new.suburb, fixed);
    new.suburb := fixed;
  end if;
  return new;
end $$;

-- runs before sites_search_keys (alphabetical), so search keys and street names see the fixed address
drop trigger if exists sites_a_suburb_case on public.sites;
create trigger sites_a_suburb_case before insert or update of suburb, address on public.sites
  for each row execute function public.suburb_case_row();
drop trigger if exists scanned_sites_suburb_case on public.scanned_sites;
create trigger scanned_sites_suburb_case before insert or update of suburb, address on public.scanned_sites
  for each row execute function public.suburb_case_row();

-- fix what's stored (the triggers do the work; site_points follows through its own trigger)
update public.sites set suburb = suburb where suburb = upper(suburb) and suburb ~ '[[:alpha:]]';
update public.scanned_sites set suburb = suburb where suburb = upper(suburb) and suburb ~ '[[:alpha:]]';

revoke all on function public.suburb_case_row() from public, anon, authenticated;
