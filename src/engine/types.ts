export type LngLat = [number, number];
export type Team = "hider" | "seeker";
export type Choice = "sprint" | "hide" | "distract";
export type Rng = () => number;

export interface Weather {
  tempC: number;
  precipMm: number;
  windKmh: number;
  source?: "live" | "fallback";
}

export interface Player {
  id: string;
  name: string;
  team: Team;
  pos: LngLat;
  energy: number; // 0..100
  sleepHours: number; // 0..12
  bars: number; // Energieriegel
  bags: number; // Schlafsäcke
  status: "free" | "caught";
}

export type Move =
  | { type: "walk"; path: LngLat[] }
  | { type: "rest" }
  | { type: "sleep" };

export type PoiKind = "bar" | "bag" | "shelter" | "camera";

export interface Poi {
  id: string;
  kind: PoiKind;
  pos: LngLat;
  taken: boolean;
}

export interface Area {
  center: LngLat;
  radiusM: number;
}

export interface Knowledge {
  pos: LngLat;
  radiusM: number;
  round: number;
}

export interface GameState {
  round: number; // 1-basiert
  maxRounds: number;
  area: Area;
  players: Player[];
  pois: Poi[];
  /** Was das Such-Team zuletzt über jeden Versteckten weiß (Ping/Sichtung). */
  knowledge: Record<string, Knowledge>;
  winner: "hiders" | "seekers" | null;
}

export type EventKind =
  | "ping"
  | "sighting"
  | "collect"
  | "sleep"
  | "encounter"
  | "escaped"
  | "showdown"
  | "caught"
  | "info";

export interface GameEvent {
  kind: EventKind;
  round: number;
  text: string;
  pos?: LngLat;
  radiusM?: number;
  /** Nur das Such-Team sieht dieses Ereignis (z. B. Pings). */
  visibleTo?: Team | "all";
}
