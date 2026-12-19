create table if not exists public.chess_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists chess_profiles_username_ci_idx
  on public.chess_profiles (lower(username));

create table if not exists public.chess_games (
  id uuid primary key default gen_random_uuid(),
  white_player uuid not null references auth.users(id) on delete cascade,
  black_player uuid references auth.users(id) on delete set null,
  status text not null default 'waiting'
    check (status in ('waiting', 'in_progress', 'completed', 'cancelled')),
  fen text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  pgn text not null default '',
  result text,
  winner_player uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_move_at timestamptz,
  constraint chess_games_distinct_players check (black_player is null or black_player <> white_player)
);

create index if not exists chess_games_lobby_idx
  on public.chess_games (status, created_at desc);
create index if not exists chess_games_white_player_idx
  on public.chess_games (white_player);
create index if not exists chess_games_black_player_idx
  on public.chess_games (black_player);

create or replace function public.chess_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists chess_profiles_touch_updated_at on public.chess_profiles;
create trigger chess_profiles_touch_updated_at
before update on public.chess_profiles
for each row execute function public.chess_touch_updated_at();

drop trigger if exists chess_games_touch_updated_at on public.chess_games;
create trigger chess_games_touch_updated_at
before update on public.chess_games
for each row execute function public.chess_touch_updated_at();

alter table public.chess_profiles enable row level security;
alter table public.chess_games enable row level security;

drop policy if exists "Chess usernames are public" on public.chess_profiles;
create policy "Chess usernames are public"
on public.chess_profiles for select
to anon, authenticated
using (true);

drop policy if exists "Users can create their own Chess profile" on public.chess_profiles;
create policy "Users can create their own Chess profile"
on public.chess_profiles for insert
to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own Chess profile" on public.chess_profiles;
create policy "Users can update their own Chess profile"
on public.chess_profiles for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Lobby and players can read Chess games" on public.chess_games;
create policy "Lobby and players can read Chess games"
on public.chess_games for select
to authenticated
using (
  status = 'waiting'
  or (select auth.uid()) = white_player
  or (select auth.uid()) = black_player
);

grant select on public.chess_profiles to anon, authenticated;
grant insert, update on public.chess_profiles to authenticated;
grant select on public.chess_games to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'chess_games'
  ) then
    alter publication supabase_realtime add table public.chess_games;
  end if;
end
$$;
