-- First sign-in: while no admin exists, the login page may create an account (it becomes the admin).
-- After that, public sign-ups are switched off in Supabase Auth and closers join only by invite.
create or replace function public.setup_needed() returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from profiles where role = 'admin')
$$;
revoke execute on function public.setup_needed() from public;
grant execute on function public.setup_needed() to anon, authenticated;
