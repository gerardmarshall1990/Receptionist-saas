-- Background jobs: a lease so only one runner works a job at a time, and a heartbeat for "stalled" detection.
alter table public.jobs add column if not exists updated_at timestamptz not null default now();
alter table public.jobs add column if not exists locked_until timestamptz;

-- Claim a job for up to p_seconds. Returns the job row if claimed, nothing if someone else holds it or it's finished.
create or replace function public.claim_job(jid uuid, p_seconds int default 120) returns setof public.jobs
language sql security definer set search_path = public as $$
  update jobs set locked_until = now() + make_interval(secs => p_seconds), status = 'running', updated_at = now()
  where id = jid and status in ('queued', 'running') and (locked_until is null or locked_until < now())
  returning *;
$$;
revoke execute on function public.claim_job(uuid, int) from public, anon, authenticated;
grant execute on function public.claim_job(uuid, int) to service_role;
