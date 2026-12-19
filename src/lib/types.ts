import type { Choice, Team, Weather } from "@/engine";

export interface GameRow {
  id: string;
  code: string;
  owner_id: string;
  status: "lobby" | "running" | "finished";
  mode: "scheduled" | "manual";
  area_lng: number;
  area_lat: number;
  area_radius_m: number;
  max_rounds: number;
  hiders_max: number;
  round: number;
  winner: "hiders" | "seekers" | null;
  weather: Weather | null;
  next_resolve_at: string | null;
}

export interface PlayerRow {
  id: string;
  game_id: string;
  user_id: string | null;
  name: string;
  team: Team;
  is_bot: boolean;
  lng: number;
  lat: number;
  energy: number;
  sleep_hours: number;
  bars: number;
  bags: number;
  status: "free" | "caught";
}

export interface PoiRow { key: string; kind: "bar" | "bag" | "shelter" | "camera"; lng: number; lat: number; taken: boolean }
export interface KnowledgeRow { hider_id: string; round: number; lng: number; lat: number; radius_m: number }
export interface EventRow {
  id: number; round: number; kind: string; text: string;
  lng: number | null; lat: number | null; radius_m: number | null; visible_to: "all" | "hider" | "seeker";
}
export interface MoveRow { round: number; move: { type: "walk"; path: [number, number][] } | { type: "rest" } | { type: "sleep" }; choice: Choice | null }
