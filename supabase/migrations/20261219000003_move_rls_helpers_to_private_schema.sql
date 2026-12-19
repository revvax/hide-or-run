create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

alter function public.is_game_member(uuid) set schema private;
alter function public.my_team(uuid) set schema private;
alter function public.game_status_of(uuid) set schema private;
alter function public.owns_player(uuid) set schema private;
