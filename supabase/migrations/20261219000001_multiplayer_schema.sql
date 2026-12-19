-- Hide or Run – Mehrspieler-Schema
-- Prinzip: Clients lesen nur, was ihr Team sehen darf (RLS = Nebel des Krieges).
-- Geschrieben wird ausschließlich über RPC-Funktionen (security definer) bzw. die Edge Functions.

create type public.game_status as enum ('lobby', 'running', 'finished');

create table public.games (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  owner_id uuid not null references auth.users (id) on delete cascade,
  status public.game_status not null default 'lobby',
  mode text not null default 'scheduled' check (mode in ('scheduled', 'manual')),
  area_lng double precision not null default 9.985 check (area_lng between -180 and 180),
  area_lat double precision not null default 53.555 check (area_lat between -90 and 90),
  area_radius_m integer not null default 3500 check (area_radius_m between 500 and 15000),
  max_rounds integer not null default 14 check (max_rounds between 1 and 60),
  hiders_max integer not null default 3 check (hiders_max between 1 and 3),
  round integer not null default 1,
  winner text check (winner in ('hiders', 'seekers')),
  weather jsonb,
  seed integer not null default floor(random() * 2147483646)::integer,
  next_resolve_at timestamptz,
  created_at timestamptz not null default now()
);
create index games_owner_idx on public.games (owner_id);
create index games_due_idx on public.games (next_resolve_at) where status = 'running';

create table public.game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24),
  team text not null check (team in ('hider', 'seeker')),
  is_bot boolean not null default false,
  lng double precision not null default 0,
  lat double precision not null default 0,
  energy double precision not null default 70,
  sleep_hours double precision not null default 4,
  bars integer not null default 0,
  bags integer not null default 0,
  status text not null default 'free' check (status in ('free', 'caught')),
  created_at timestamptz not null default now(),
  unique (game_id, user_id),
  check ((is_bot and user_id is null) or (not is_bot and user_id is not null))
);
create index game_players_game_idx on public.game_players (game_id);
create index game_players_user_idx on public.game_players (user_id);

create table public.pois (
  game_id uuid not null references public.games (id) on delete cascade,
  key text not null,
  kind text not null check (kind in ('bar', 'bag', 'shelter', 'camera')),
  lng double precision not null,
  lat double precision not null,
  taken boolean not null default false,
  primary key (game_id, key)
);

-- Geheime Züge: nur der eigene Spieler darf seinen Zug lesen.
create table public.moves (
  game_id uuid not null references public.games (id) on delete cascade,
  round integer not null,
  player_id uuid not null references public.game_players (id) on delete cascade,
  move jsonb not null,
  choice text check (choice in ('sprint', 'hide', 'distract')),
  updated_at timestamptz not null default now(),
  primary key (game_id, round, player_id)
);
create index moves_player_idx on public.moves (player_id);

-- Was das Such-Team über jeden Versteckten weiß (Ping / Kamera-Sichtung).
create table public.knowledge (
  game_id uuid not null references public.games (id) on delete cascade,
  hider_id uuid not null references public.game_players (id) on delete cascade,
  round integer not null,
  lng double precision not null,
  lat double precision not null,
  radius_m double precision not null,
  primary key (game_id, hider_id)
);
create index knowledge_hider_idx on public.knowledge (hider_id);

create table public.events (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.games (id) on delete cascade,
  round integer not null,
  kind text not null,
  text text not null,
  lng double precision,
  lat double precision,
  radius_m double precision,
  visible_to text not null default 'all' check (visible_to in ('all', 'hider', 'seeker')),
  created_at timestamptz not null default now()
);
create index events_game_idx on public.events (game_id, id);

-- ---------------------------------------------------------------- Hilfsfunktionen für RLS
create function public.is_game_member(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.game_players gp
    where gp.game_id = gid and gp.user_id = (select auth.uid())
  );
$$;

create function public.my_team(gid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select gp.team from public.game_players gp
  where gp.game_id = gid and gp.user_id = (select auth.uid()) limit 1;
$$;

create function public.game_status_of(gid uuid) returns public.game_status
language sql stable security definer set search_path = '' as $$
  select g.status from public.games g where g.id = gid;
$$;

create function public.owns_player(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.game_players gp
    where gp.id = pid and gp.user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_game_member(uuid), public.my_team(uuid),
  public.game_status_of(uuid), public.owns_player(uuid) from public, anon;
grant execute on function public.is_game_member(uuid), public.my_team(uuid),
  public.game_status_of(uuid), public.owns_player(uuid) to authenticated;

-- ---------------------------------------------------------------- RLS
alter table public.games enable row level security;
alter table public.game_players enable row level security;
alter table public.pois enable row level security;
alter table public.moves enable row level security;
alter table public.knowledge enable row level security;
alter table public.events enable row level security;

create policy games_select on public.games for select to authenticated
  using (owner_id = (select auth.uid()) or public.is_game_member(id));

-- Eigene Zeile immer; Mitspieler im Lobby-Raum und nach Spielende; im Spiel nur das eigene Team.
create policy players_select on public.game_players for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      public.is_game_member(game_id)
      and (
        public.game_status_of(game_id) in ('lobby', 'finished')
        or team = public.my_team(game_id)
      )
    )
  );

create policy pois_select on public.pois for select to authenticated
  using (public.is_game_member(game_id));

create policy moves_select_own on public.moves for select to authenticated
  using (public.owns_player(player_id));

create policy knowledge_select on public.knowledge for select to authenticated
  using (
    public.is_game_member(game_id)
    and (public.my_team(game_id) = 'seeker' or public.game_status_of(game_id) = 'finished')
  );

create policy events_select on public.events for select to authenticated
  using (
    public.is_game_member(game_id)
    and (
      visible_to = 'all'
      or visible_to = public.my_team(game_id)
      or public.game_status_of(game_id) = 'finished'
    )
  );

-- Clients dürfen nichts direkt schreiben.
revoke all on public.games, public.game_players, public.pois, public.moves,
  public.knowledge, public.events from anon;
revoke insert, update, delete, truncate, references, trigger on public.games,
  public.game_players, public.pois, public.moves, public.knowledge, public.events from authenticated;

-- ---------------------------------------------------------------- Lobby-RPCs
create function public.create_game(
  p_name text,
  p_team text default 'hider',
  p_mode text default 'scheduled',
  p_lng double precision default 9.985,
  p_lat double precision default 53.555,
  p_radius integer default 3500,
  p_max_rounds integer default 14
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  gid uuid;
  gcode text;
  open_games integer;
  nm text := btrim(coalesce(p_name, ''));
begin
  if uid is null then raise exception 'Nicht angemeldet' using errcode = '28000'; end if;
  if char_length(nm) not between 1 and 24 then raise exception 'Name: 1 bis 24 Zeichen'; end if;
  if p_team not in ('hider', 'seeker') then raise exception 'Ungültiges Team'; end if;
  if p_mode not in ('scheduled', 'manual') then raise exception 'Ungültiger Modus'; end if;
  if p_radius not between 500 and 15000 then raise exception 'Radius: 500 bis 15000 m'; end if;
  if p_max_rounds not between 1 and 60 then raise exception 'Runden: 1 bis 60'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Ungültige Koordinaten';
  end if;
  select count(*) into open_games from public.games g
    where g.owner_id = uid and g.status <> 'finished';
  if open_games >= 5 then raise exception 'Zu viele offene Partien (max. 5)'; end if;

  loop
    select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::integer, 1), '')
      into gcode from generate_series(1, 6);
    exit when not exists (select 1 from public.games g where g.code = gcode);
  end loop;

  insert into public.games (code, owner_id, mode, area_lng, area_lat, area_radius_m, max_rounds)
    values (gcode, uid, p_mode, p_lng, p_lat, p_radius, p_max_rounds)
    returning id into gid;
  insert into public.game_players (game_id, user_id, name, team) values (gid, uid, nm, p_team);
  return jsonb_build_object('id', gid, 'code', gcode);
end $$;

create function public.join_game(p_code text, p_name text, p_team text default 'seeker')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  nm text := btrim(coalesce(p_name, ''));
  team_count integer;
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
  select count(*) into team_count from public.game_players gp
    where gp.game_id = g.id and gp.team = p_team;
  if p_team = 'hider' and team_count >= g.hiders_max then
    raise exception 'Versteck-Team ist voll (max. %)', g.hiders_max;
  end if;
  if p_team = 'seeker' and team_count >= 12 then raise exception 'Such-Team ist voll'; end if;
  insert into public.game_players (game_id, user_id, name, team) values (g.id, uid, nm, p_team);
  return g.id;
end $$;

create function public.set_team(p_game uuid, p_team text) returns void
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
  end if;
  update public.game_players gp set team = p_team where gp.game_id = g.id and gp.user_id = uid;
end $$;

create function public.leave_game(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
begin
  if uid is null then raise exception 'Nicht angemeldet' using errcode = '28000'; end if;
  select * into g from public.games where id = p_game for update;
  if not found then return; end if;
  if g.status <> 'lobby' then raise exception 'Laufende Partie kann nicht verlassen werden'; end if;
  if g.owner_id = uid then
    delete from public.games where id = g.id;
  else
    delete from public.game_players gp where gp.game_id = g.id and gp.user_id = uid;
  end if;
end $$;

-- Geheimer Zug für die laufende Runde. Der Server speichert nur, was die Engine versteht.
create function public.submit_move(p_game uuid, p_move jsonb, p_choice text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  pl public.game_players;
  clean jsonb;
  mtype text;
begin
  if uid is null then raise exception 'Nicht angemeldet' using errcode = '28000'; end if;
  select * into g from public.games where id = p_game;
  if not found or g.status <> 'running' then raise exception 'Partie läuft nicht'; end if;
  if g.next_resolve_at is not null and now() >= g.next_resolve_at then
    raise exception 'Planungsschluss ist vorbei';
  end if;
  select * into pl from public.game_players gp where gp.game_id = g.id and gp.user_id = uid;
  if not found then raise exception 'Du spielst in dieser Partie nicht mit'; end if;
  if pl.status <> 'free' then raise exception 'Du bist ausgeschieden'; end if;
  if p_choice is not null and p_choice not in ('sprint', 'hide', 'distract') then
    raise exception 'Ungültige Showdown-Wahl';
  end if;
  if p_move is null or jsonb_typeof(p_move) <> 'object' then raise exception 'Ungültiger Zug'; end if;
  mtype := p_move ->> 'type';
  if mtype = 'walk' then
    if jsonb_typeof(p_move -> 'path') <> 'array'
       or jsonb_array_length(p_move -> 'path') not between 1 and 500 then
      raise exception 'Ungültiger Pfad';
    end if;
    perform 1 from jsonb_array_elements(p_move -> 'path') e
      where jsonb_typeof(e) <> 'array' or jsonb_array_length(e) <> 2
         or jsonb_typeof(e -> 0) <> 'number' or jsonb_typeof(e -> 1) <> 'number'
         or abs((e ->> 0)::double precision) > 180 or abs((e ->> 1)::double precision) > 90;
    if found then raise exception 'Ungültiger Pfad'; end if;
    clean := jsonb_build_object('type', 'walk', 'path', p_move -> 'path');
  elsif mtype in ('rest', 'sleep') then
    clean := jsonb_build_object('type', mtype);
  else
    raise exception 'Ungültiger Zugtyp';
  end if;
  insert into public.moves (game_id, round, player_id, move, choice)
    values (g.id, g.round, pl.id, clean, p_choice)
  on conflict (game_id, round, player_id)
    do update set move = excluded.move, choice = excluded.choice, updated_at = now();
end $$;

revoke all on function public.create_game(text, text, text, double precision, double precision, integer, integer),
  public.join_game(text, text, text), public.set_team(uuid, text),
  public.leave_game(uuid), public.submit_move(uuid, jsonb, text) from public, anon;
grant execute on function public.create_game(text, text, text, double precision, double precision, integer, integer),
  public.join_game(text, text, text), public.set_team(uuid, text),
  public.leave_game(uuid), public.submit_move(uuid, jsonb, text) to authenticated;

-- ---------------------------------------------------------------- Server-seitig (nur service_role)
create function public.apply_start(p_game uuid, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  hiders integer;
  seekers integer;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'lobby' then raise exception 'Partie nicht in der Lobby'; end if;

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

create function public.apply_round(p_game uuid, p_expected_round integer, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  new_status public.game_status;
begin
  select * into g from public.games where id = p_game for update;
  if not found then raise exception 'Partie fehlt'; end if;
  if g.status <> 'running' or g.round <> p_expected_round then
    raise exception 'Runde nicht mehr aktuell' using errcode = '40001';
  end if;

  update public.game_players gp set
    lng = u.lng, lat = u.lat, energy = u.energy, sleep_hours = u.sleep_hours,
    bars = u.bars, bags = u.bags, status = u.status
  from jsonb_to_recordset(coalesce(p_payload -> 'players', '[]'::jsonb))
    as u(id uuid, lng double precision, lat double precision, energy double precision,
         sleep_hours double precision, bars integer, bags integer, status text)
  where gp.id = u.id and gp.game_id = p_game;

  update public.pois p set taken = true
  where p.game_id = p_game
    and p.key in (select jsonb_array_elements_text(coalesce(p_payload -> 'pois_taken', '[]'::jsonb)));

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

-- ---------------------------------------------------------------- Realtime
alter publication supabase_realtime add table public.games, public.game_players,
  public.events, public.knowledge;
