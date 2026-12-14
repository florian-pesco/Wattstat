-- Wattstat v2: online play (authoritative edge function), friends, feed, photos.
-- Purely additive: existing tables (profiles, games, rounds) keep their data and policies.

-- ---------------------------------------------------------------------------
-- Existing tables: small additive columns
-- ---------------------------------------------------------------------------
alter table public.games
  add column if not exists source text not null default 'wattblock' check (source in ('wattblock', 'online')),
  add column if not exists match_id uuid;

alter table public.rounds
  add column if not exists details jsonb;

-- ---------------------------------------------------------------------------
-- Public profile lookups (profiles RLS stays "own row only" because it holds email)
-- ---------------------------------------------------------------------------
create or replace function public.search_profiles(query text)
returns table (user_id uuid, username text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id, p.username
  from public.profiles p
  where auth.uid() is not null
    and length(trim(query)) >= 2
    and p.username ilike '%' || replace(replace(trim(query), '%', ''), '_', '\_') || '%'
    and p.user_id <> auth.uid()
  order by p.username
  limit 20;
$$;

create or replace function public.get_profiles(ids uuid[])
returns table (user_id uuid, username text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id, p.username
  from public.profiles p
  where auth.uid() is not null and p.user_id = any(ids);
$$;

-- ---------------------------------------------------------------------------
-- Friends
-- ---------------------------------------------------------------------------
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id) on delete cascade,
  addressee_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default timezone('utc', now()),
  check (requester_id <> addressee_id)
);

create unique index if not exists friendships_pair_idx
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index if not exists friendships_addressee_idx on public.friendships (addressee_id);

alter table public.friendships enable row level security;

create policy "friendships_select_involved" on public.friendships
for select to authenticated
using ((select auth.uid()) in (requester_id, addressee_id));

create policy "friendships_insert_as_requester" on public.friendships
for insert to authenticated
with check ((select auth.uid()) = requester_id and status = 'pending');

create policy "friendships_accept_as_addressee" on public.friendships
for update to authenticated
using ((select auth.uid()) = addressee_id)
with check ((select auth.uid()) = addressee_id and status = 'accepted');

create policy "friendships_delete_involved" on public.friendships
for delete to authenticated
using ((select auth.uid()) in (requester_id, addressee_id));

create or replace function public.are_friends(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester_id = a and f.addressee_id = b) or (f.requester_id = b and f.addressee_id = a))
  );
$$;

-- Aggregate stats of a friend (or yourself). Only numbers, never raw games.
create or replace function public.get_player_summary(target uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is null or not (target = auth.uid() or public.are_friends(auth.uid(), target)) then null
    else (
      select jsonb_build_object(
        'games', count(*),
        'wins', count(*) filter (where g.winner_team = 'A'),
        'onlineGames', count(*) filter (where g.source = 'online'),
        'pointsScored', coalesce(sum(g.final_total_a), 0),
        'pointsConceded', coalesce(sum(g.final_total_b), 0),
        'lastPlayedAt', max(g.played_at)
      )
      from public.games g
      where g.user_id = target
    )
  end;
$$;

-- ---------------------------------------------------------------------------
-- Online matches
-- ---------------------------------------------------------------------------
create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  host_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished', 'abandoned')),
  target_score integer not null check (target_score in (11, 15, 18)),
  score_a integer not null default 0,
  score_b integer not null default 0,
  winner_team text check (winner_team in ('A', 'B')),
  version integer not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  finished_at timestamptz
);

create index if not exists matches_status_idx on public.matches (status, updated_at desc);

create table if not exists public.match_seats (
  match_id uuid not null references public.matches (id) on delete cascade,
  seat integer not null check (seat between 0 and 3),
  user_id uuid references auth.users (id) on delete set null,
  is_bot boolean not null default false,
  display_name text not null,
  joined_at timestamptz not null default timezone('utc', now()),
  primary key (match_id, seat)
);

create index if not exists match_seats_user_idx on public.match_seats (user_id);

-- Full (secret) game state. Only the edge function (service role) reads/writes it.
create table if not exists public.match_states (
  match_id uuid primary key references public.matches (id) on delete cascade,
  version integer not null,
  state jsonb not null,
  updated_at timestamptz not null default timezone('utc', now())
);

-- Per-player projection of the state: only your own cards are in here.
create table if not exists public.match_views (
  match_id uuid not null references public.matches (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  version integer not null,
  view jsonb not null,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (match_id, user_id)
);

-- Full-information action log (deals, announcements, raises, card plays) for analysis / model training.
create table if not exists public.match_events (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.matches (id) on delete cascade,
  seq integer not null,
  actor_seat integer,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  unique (match_id, seq)
);

alter table public.matches enable row level security;
alter table public.match_seats enable row level security;
alter table public.match_states enable row level security;
alter table public.match_views enable row level security;
alter table public.match_events enable row level security;

-- Lobby info (code, status, scores, seat names) is not secret.
create policy "matches_select_authenticated" on public.matches
for select to authenticated using (true);

create policy "match_seats_select_authenticated" on public.match_seats
for select to authenticated using (true);

create policy "match_views_select_own" on public.match_views
for select to authenticated using ((select auth.uid()) = user_id);

-- match_states / match_events: no policies => no client access at all.

alter publication supabase_realtime add table public.match_views;
alter publication supabase_realtime add table public.match_seats;
alter publication supabase_realtime add table public.matches;

-- ---------------------------------------------------------------------------
-- Feed posts + photos
-- ---------------------------------------------------------------------------
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users (id) on delete cascade,
  game_id uuid references public.games (id) on delete set null,
  body text check (char_length(body) <= 1000),
  photo_path text,
  game_summary jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists posts_author_created_idx on public.posts (author_id, created_at desc);

alter table public.posts enable row level security;

create policy "posts_select_self_or_friends" on public.posts
for select to authenticated
using ((select auth.uid()) = author_id or public.are_friends((select auth.uid()), author_id));

create policy "posts_insert_own" on public.posts
for insert to authenticated
with check ((select auth.uid()) = author_id);

create policy "posts_delete_own" on public.posts
for delete to authenticated
using ((select auth.uid()) = author_id);

create table if not exists public.post_likes (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (post_id, user_id)
);

alter table public.post_likes enable row level security;

create policy "post_likes_select_visible" on public.post_likes
for select to authenticated
using (exists (select 1 from public.posts p where p.id = post_id));

create policy "post_likes_insert_own" on public.post_likes
for insert to authenticated
with check ((select auth.uid()) = user_id and exists (select 1 from public.posts p where p.id = post_id));

create policy "post_likes_delete_own" on public.post_likes
for delete to authenticated
using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "photos_insert_own_folder" on storage.objects
for insert to authenticated
with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "photos_delete_own_folder" on storage.objects
for delete to authenticated
using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Readable if it's yours or a friend's folder.
create policy "photos_select_self_or_friends" on storage.objects
for select to authenticated
using (
  bucket_id = 'photos'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or public.are_friends((select auth.uid()), ((storage.foldername(name))[1])::uuid)
  )
);

alter table public.matches add column if not exists rematch_code text;
alter table public.matches add column if not exists options jsonb not null default '{}'::jsonb;

-- Hardening (applied as a separate migration "harden_function_grants")
revoke execute on function public.search_profiles(text) from public, anon;
revoke execute on function public.get_profiles(uuid[]) from public, anon;
revoke execute on function public.get_player_summary(uuid) from public, anon;
revoke execute on function public.are_friends(uuid, uuid) from public, anon;
grant execute on function public.search_profiles(text) to authenticated;
grant execute on function public.get_profiles(uuid[]) to authenticated;
grant execute on function public.get_player_summary(uuid) to authenticated;
grant execute on function public.are_friends(uuid, uuid) to authenticated;
alter function public.set_updated_at() set search_path = '';
