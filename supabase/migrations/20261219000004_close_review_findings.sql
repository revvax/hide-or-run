-- Folgen aus dem unabhängigen Review (Nebel des Krieges + Atomarität).
--
-- 1) Der Zufall der Server-Auswertung ist jetzt nicht mehr aus einem lesbaren Seed ableitbar:
--    games.seed entfällt, die Edge Functions ziehen aus einem kryptografischen Zufall.
-- 2) Welche Ressourcen ein Versteckter eingesammelt hat, steht nicht mehr in pois.taken
--    (für Sucher lesbar), sondern in poi_pickups (nur Versteck-Team, nach Spielende alle).
-- 3) apply_start / apply_round prüfen, dass Lobby bzw. Züge seit dem Lesen unverändert sind.
-- 4) set_team begrenzt das Such-Team wie join_game; Mitgliedschaften pro Nutzer sind begrenzt.

alter table public.games drop column seed;

create table public.poi_pickups (
  game_id uuid not null,
  key text not null,
  primary key (game_id, key),
  foreign key (game_id, key) references public.pois (game_id, key) on delete cascade
);
insert into public.poi_pickups (game_id, key) select game_id, key from public.pois where taken;
alter table public.pois drop column taken;

alter table public.poi_pickups enable row level security;
create policy poi_pickups_select on public.poi_pickups for select to authenticated
  using (
    private.is_game_member(game_id)
    and (private.my_team(game_id) = 'hider' or private.game_status_of(game_id) = 'finished')
  );
revoke all on public.poi_pickups from anon;
revoke insert, update, delete, truncate, references, trigger on public.poi_pickups from authenticated;

-- ---------------------------------------------------------------- Lobby
create or replace function public.join_game(p_code text, p_name text, p_team text default 'seeker')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  nm text := btrim(coalesce(p_name, ''));
  team_count integer;
  memberships integer;
begin
  if uid is null then raise exception 'Nicht angemeldet' using errcode = '28000'; end if;
  if char_length(nm) not between 1 and 24 then raise exception 'Name: 1 bis 24 Zeichen'; end if;
  if p_team not in ('hider', 'seeker') then raise exception 'Ungültiges Team'; end if;
  select * into g from public.games where code = upper(btrim(coalesce(p_code, ''))) for update;
  if not found then raise exception 'Partie nicht gefunden'; end if;
  if exists (select 1 from public.game_players gp where gp.game_id = g.id and gp.user_id = uid) then
    return g.id;
  end if;
  if g.status <> 'lobby' then raise exception 'Partie läuft schon'; end if;
  select count(*) into memberships from public.game_players gp
    join public.games og on og.id = gp.game_id
    where gp.user_id = uid and og.status <> 'finished';
  if memberships >= 10 then raise exception 'Zu viele offene Partien (max. 10)'; end if;
  select count(*) into team_count from public.game_players gp
    where gp.game_id = g.id and gp.team = p_team and not gp.is_bot;
  if p_team = 'hider' and team_count >= g.hiders_max then
    raise exception 'Versteck-Team ist voll (max. %)', g.hiders_max;
  end if;
  if p_team = 'seeker' and team_count >= 12 then raise exception 'Such-Team ist voll'; end if;
  insert into public.game_players (game_id, user_id, name, team) values (g.id, uid, nm, p_team);
  return g.id;
end $$;

create or replace function public.set_team(p_game uuid, p_team text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  n integer;
begin
  if uid is null then raise exception 'Nicht angemeldet' using errcode = '28000'; end if;
  if p_team not in ('hider', 'seeker') then raise exception 'Ungültiges Team'; end if;
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'lobby' then raise exception 'Nur in der Lobby möglich'; end if;
  if p_team = 'hider' then
    select count(*) into n from public.game_players gp
      where gp.game_id = g.id and gp.team = 'hider' and gp.user_id is distinct from uid;
    if n >= g.hiders_max then raise exception 'Versteck-Team ist voll'; end if;
  else
    select count(*) into n from public.game_players gp
      where gp.game_id = g.id and gp.team = 'seeker' and not gp.is_bot and gp.user_id is distinct from uid;
    if n >= 12 then raise exception 'Such-Team ist voll'; end if;
  end if;
  update public.game_players gp set team = p_team where gp.game_id = g.id and gp.user_id = uid;
end $$;

-- ---------------------------------------------------------------- Server-seitig (nur service_role)
create or replace function public.apply_start(p_game uuid, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  hiders integer;
  seekers integer;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'lobby' then raise exception 'Partie nicht in der Lobby'; end if;

  -- Die Spielerliste muss seit dem Berechnen der Startpositionen unverändert sein
  -- (kein Nachzügler ohne Position, kein Teamwechsel mit falschem Startbestand).
  if exists (
    select 1 from public.game_players gp
    where gp.game_id = p_game and not gp.is_bot
      and not exists (
        select 1
        from jsonb_to_recordset(coalesce(p_payload -> 'players', '[]'::jsonb)) as u(id uuid, team text)
        where u.id = gp.id and u.team = gp.team
      )
  ) then
    raise exception 'Lobby hat sich geändert' using errcode = '40001';
  end if;

  update public.game_players gp set
    lng = u.lng, lat = u.lat, energy = u.energy, sleep_hours = u.sleep_hours, bars = u.bars, bags = u.bags
  from jsonb_to_recordset(coalesce(p_payload -> 'players', '[]'::jsonb))
    as u(id uuid, lng double precision, lat double precision, energy double precision,
         sleep_hours double precision, bars integer, bags integer)
  where gp.id = u.id and gp.game_id = p_game;

  insert into public.game_players (game_id, name, team, is_bot, lng, lat, energy, sleep_hours, bars, bags)
  select p_game, b.name, 'seeker', true, b.lng, b.lat, b.energy, b.sleep_hours, b.bars, b.bags
  from jsonb_to_recordset(coalesce(p_payload -> 'bots', '[]'::jsonb))
    as b(name text, lng double precision, lat double precision, energy double precision,
         sleep_hours double precision, bars integer, bags integer);

  select count(*) filter (where team = 'hider'), count(*) filter (where team = 'seeker')
    into hiders, seekers from public.game_players where game_id = p_game;
  if hiders < 1 or seekers < 1 then raise exception 'Es braucht mindestens 1 Versteckten und 1 Sucher'; end if;
  if hiders > g.hiders_max then raise exception 'Zu viele Versteckte (max. %)', g.hiders_max; end if;

  insert into public.pois (game_id, key, kind, lng, lat)
  select p_game, q.key, q.kind, q.lng, q.lat
  from jsonb_to_recordset(coalesce(p_payload -> 'pois', '[]'::jsonb))
    as q(key text, kind text, lng double precision, lat double precision);

  update public.games set
    status = 'running', round = 1,
    weather = p_payload -> 'weather',
    next_resolve_at = nullif(p_payload ->> 'next_resolve_at', '')::timestamptz
  where id = p_game;
end $$;

create or replace function public.apply_round(p_game uuid, p_expected_round integer, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  new_status public.game_status;
  move_count integer;
  move_stamp timestamptz;
begin
  select * into g from public.games where id = p_game for update;
  if not found then raise exception 'Partie fehlt'; end if;
  if g.status <> 'running' or g.round <> p_expected_round then
    raise exception 'Runde nicht mehr aktuell' using errcode = '40001';
  end if;

  -- Züge, die während der Auswertung eingegangen sind, dürfen nicht still verloren gehen.
  select count(*), max(m.updated_at) into move_count, move_stamp
    from public.moves m where m.game_id = p_game and m.round = g.round;
  if move_count <> coalesce((p_payload #>> '{moves,count}')::integer, 0)
     or move_stamp is distinct from nullif(p_payload #>> '{moves,stamp}', '')::timestamptz then
    raise exception 'Züge geändert' using errcode = '40001';
  end if;

  update public.game_players gp set
    lng = u.lng, lat = u.lat, energy = u.energy, sleep_hours = u.sleep_hours,
    bars = u.bars, bags = u.bags, status = u.status
  from jsonb_to_recordset(coalesce(p_payload -> 'players', '[]'::jsonb))
    as u(id uuid, lng double precision, lat double precision, energy double precision,
         sleep_hours double precision, bars integer, bags integer, status text)
  where gp.id = u.id and gp.game_id = p_game;

  insert into public.poi_pickups (game_id, key)
  select p_game, p.key
  from public.pois p
  where p.game_id = p_game
    and p.key in (select jsonb_array_elements_text(coalesce(p_payload -> 'pois_taken', '[]'::jsonb)))
  on conflict do nothing;

  insert into public.knowledge (game_id, hider_id, round, lng, lat, radius_m)
  select p_game, k.hider_id, k.round, k.lng, k.lat, k.radius_m
  from jsonb_to_recordset(coalesce(p_payload -> 'knowledge', '[]'::jsonb))
    as k(hider_id uuid, round integer, lng double precision, lat double precision, radius_m double precision)
  on conflict (game_id, hider_id) do update set
    round = excluded.round, lng = excluded.lng, lat = excluded.lat, radius_m = excluded.radius_m;

  insert into public.events (game_id, round, kind, text, lng, lat, radius_m, visible_to)
  select p_game, e.round, e.kind, e.text, e.lng, e.lat, e.radius_m, coalesce(e.visible_to, 'all')
  from jsonb_to_recordset(coalesce(p_payload -> 'events', '[]'::jsonb))
    as e(round integer, kind text, text text, lng double precision, lat double precision,
         radius_m double precision, visible_to text);

  new_status := case when p_payload ->> 'winner' is null then 'running'::public.game_status
                     else 'finished'::public.game_status end;
  update public.games set
    round = (p_payload ->> 'round')::integer,
    status = new_status,
    winner = p_payload ->> 'winner',
    weather = p_payload -> 'weather',
    next_resolve_at = case when new_status = 'finished' then null
                           else nullif(p_payload ->> 'next_resolve_at', '')::timestamptz end
  where id = p_game;
end $$;

revoke all on function public.apply_start(uuid, jsonb), public.apply_round(uuid, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_start(uuid, jsonb), public.apply_round(uuid, integer, jsonb)
  to service_role;
