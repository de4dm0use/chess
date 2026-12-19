create table if not exists public.chess_auth_rate_limits (
  bucket_hash text not null,
  action text not null check (action in ('signup', 'login')),
  attempts integer not null default 0 check (attempts >= 0),
  window_started_at timestamptz not null default now(),
  primary key (bucket_hash, action)
);

alter table public.chess_auth_rate_limits enable row level security;
revoke all on table public.chess_auth_rate_limits from anon, authenticated;
grant select, insert, update, delete on table public.chess_auth_rate_limits to service_role;

create or replace function public.chess_take_auth_rate_limit(
  p_bucket_hash text,
  p_action text,
  p_max_attempts integer,
  p_window_seconds integer
) returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_allowed boolean := false;
  v_now timestamptz := now();
begin
  if p_action not in ('signup', 'login')
     or p_max_attempts < 1
     or p_window_seconds < 1
     or length(p_bucket_hash) <> 64 then
    raise exception 'Invalid auth rate limit request';
  end if;

  insert into public.chess_auth_rate_limits (
    bucket_hash, action, attempts, window_started_at
  ) values (
    p_bucket_hash, p_action, 1, v_now
  )
  on conflict (bucket_hash, action) do update
    set attempts = case
          when public.chess_auth_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds) then 1
          else public.chess_auth_rate_limits.attempts + 1
        end,
        window_started_at = case
          when public.chess_auth_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds) then v_now
          else public.chess_auth_rate_limits.window_started_at
        end
    where public.chess_auth_rate_limits.window_started_at
          <= v_now - make_interval(secs => p_window_seconds)
       or public.chess_auth_rate_limits.attempts < p_max_attempts
  returning true into v_allowed;

  return coalesce(v_allowed, false);
end;
$$;

revoke all on function public.chess_take_auth_rate_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.chess_take_auth_rate_limit(text, text, integer, integer) to service_role;