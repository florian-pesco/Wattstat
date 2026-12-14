-- Fixes from the independent review (2026-12-11).

-- 1) Friendships: only the status may be updated (previously requester_id could be rewritten to force a friendship).
revoke update on public.friendships from authenticated;
grant update (status) on public.friendships to authenticated;

-- are_friends: only answers questions about the caller (prevents probing the social graph).
create or replace function public.are_friends(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (auth.uid() is null or auth.uid() in (a, b)) and exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester_id = a and f.addressee_id = b) or (f.requester_id = b and f.addressee_id = a))
  );
$$;

-- 4) One seat per user per match.
create unique index if not exists match_seats_user_unique
  on public.match_seats (match_id, user_id) where user_id is not null;

-- 10) Deleting the host's account must not delete everyone's match log.
alter table public.matches alter column host_id drop not null;
alter table public.matches drop constraint if exists matches_host_id_fkey;
alter table public.matches
  add constraint matches_host_id_fkey foreign key (host_id) references auth.users (id) on delete set null;

-- 8) Tables are only visible to the people sitting at them; codes resolve through get_table().
create or replace function public.is_seated(m uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.match_seats s where s.match_id = m and s.user_id = auth.uid());
$$;

drop policy if exists "matches_select_authenticated" on public.matches;
create policy "matches_select_seated" on public.matches
for select to authenticated using (public.is_seated(id));

drop policy if exists "match_seats_select_authenticated" on public.match_seats;
create policy "match_seats_select_seated" on public.match_seats
for select to authenticated using (public.is_seated(match_id));

create or replace function public.get_table(p_code text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'match', to_jsonb(m),
    'seats', coalesce((
      select jsonb_agg(jsonb_build_object(
        'match_id', s.match_id, 'seat', s.seat, 'user_id', s.user_id, 'is_bot', s.is_bot, 'display_name', s.display_name
      ) order by s.seat)
      from public.match_seats s where s.match_id = m.id
    ), '[]'::jsonb)
  )
  from public.matches m
  where auth.uid() is not null and m.code = upper(trim(p_code));
$$;

-- 11) Only the server may write online games.
create or replace function public.guard_online_games()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.source = 'online' or new.match_id is not null then
      raise exception 'online games are written by the server only';
    end if;
    if tg_op = 'UPDATE' and old.source = 'online' then
      raise exception 'online games cannot be edited';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists games_guard_online on public.games;
create trigger games_guard_online
before insert or update on public.games
for each row execute function public.guard_online_games();

-- 3) Atomic commit of a game step: state (compare-and-swap), events, views, match row and game records.
create or replace function public.commit_match_state(
  p_match_id uuid,
  p_prev_version integer,
  p_state jsonb,
  p_events jsonb,
  p_views jsonb,
  p_match jsonb,
  p_games jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
  v_seq integer;
  g jsonb;
begin
  if p_prev_version is null then
    insert into public.match_states (match_id, version, state)
    values (p_match_id, (p_state->>'version')::integer, p_state)
    on conflict (match_id) do nothing;
  else
    update public.match_states
    set version = (p_state->>'version')::integer, state = p_state, updated_at = timezone('utc', now())
    where match_id = p_match_id and version = p_prev_version;
  end if;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return false;
  end if;

  -- The state row is locked by the statement above, so seq numbering cannot race.
  select coalesce(max(seq), 0) into v_seq from public.match_events where match_id = p_match_id;
  insert into public.match_events (match_id, seq, actor_seat, type, payload)
  select p_match_id, v_seq + e.ord::integer, (e.value->>'seat')::integer, e.value->>'type', coalesce(e.value->'payload', '{}'::jsonb)
  from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) with ordinality as e(value, ord);

  insert into public.match_views (match_id, user_id, version, view, updated_at)
  select p_match_id, (v.value->>'user_id')::uuid, (v.value->>'version')::integer, v.value->'view', timezone('utc', now())
  from jsonb_array_elements(coalesce(p_views, '[]'::jsonb)) as v(value)
  on conflict (match_id, user_id) do update
    set version = excluded.version, view = excluded.view, updated_at = excluded.updated_at
    where public.match_views.version < excluded.version;

  update public.matches
  set status = p_match->>'status',
      score_a = (p_match->>'score_a')::integer,
      score_b = (p_match->>'score_b')::integer,
      winner_team = p_match->>'winner_team',
      finished_at = case when p_match->>'status' = 'finished' then coalesce(finished_at, timezone('utc', now())) else null end,
      version = version + 1,
      updated_at = timezone('utc', now())
  where id = p_match_id;

  for g in select value from jsonb_array_elements(coalesce(p_games, '[]'::jsonb)) loop
    insert into public.games (
      id, user_id, played_at, target_score, team_a_name, team_a_players, team_b_name, team_b_players,
      final_total_a, final_total_b, winner_team, team_a_player_1_profile_id,
      first_round_schlag_seat, first_round_trumpf_seat, note, source, match_id
    ) values (
      (g->>'id')::uuid, (g->>'user_id')::uuid, (g->>'played_at')::timestamptz, (g->>'target_score')::integer,
      'Dein Team', array(select jsonb_array_elements_text(g->'team_a_players')),
      'Gegner', array(select jsonb_array_elements_text(g->'team_b_players')),
      (g->>'final_total_a')::integer, (g->>'final_total_b')::integer, g->>'winner_team', (g->>'user_id')::uuid,
      g->>'first_round_schlag_seat', g->>'first_round_trumpf_seat', 'Online gespielt', 'online', p_match_id
    )
    on conflict (id) do nothing;
    get diagnostics v_rows = row_count;
    if v_rows > 0 then
      insert into public.rounds (game_id, order_index, winner_team, points_awarded, round_type, details)
      select (g->>'id')::uuid, (r.value->>'order_index')::integer, r.value->>'winner_team',
             (r.value->>'points_awarded')::integer, 'normal', r.value->'details'
      from jsonb_array_elements(g->'rounds') as r(value);
    end if;
  end loop;

  return true;
end;
$$;

revoke execute on function public.commit_match_state(uuid, integer, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.commit_match_state(uuid, integer, jsonb, jsonb, jsonb, jsonb, jsonb) to service_role;

revoke execute on function public.get_table(text) from public, anon;
grant execute on function public.get_table(text) to authenticated;
revoke execute on function public.is_seated(uuid) from public, anon;
grant execute on function public.is_seated(uuid) to authenticated;
revoke execute on function public.are_friends(uuid, uuid) from public, anon;
grant execute on function public.are_friends(uuid, uuid) to authenticated;
