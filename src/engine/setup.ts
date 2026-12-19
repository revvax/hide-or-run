import { distM, randomPointInCircle } from "./geo";
import type { Area, GameState, LngLat, Player, Poi, Rng, Team } from "./types";

export const HAMBURG_CENTER: LngLat = [9.9937, 53.5511];
export const DEFAULT_AREA: Area = { center: [9.985, 53.555], radiusM: 3500 };
export const MIN_START_DISTANCE_M = 600;

export interface SetupOptions {
  area?: Area;
  hiders?: number;
  seekers?: number;
  maxRounds?: number;
}

export interface Spawn {
  pos: LngLat;
  energy: number;
  sleepHours: number;
  bars: number;
  bags: number;
}

/** Startposition und Startbestand. Versteckte starten „knapp“, Sucher ausgeruht. */
export function spawnPlayer(team: Team, area: Area, rng: Rng, avoid: LngLat[] = []): Spawn {
  const radius = team === "hider" ? area.radiusM * 0.5 : area.radiusM;
  let pos = randomPointInCircle(area.center, radius, rng);
  if (team === "seeker") {
    for (let i = 0; i < 30 && avoid.some((a) => distM(a, pos) < MIN_START_DISTANCE_M); i++) {
      pos = randomPointInCircle(area.center, radius, rng);
    }
  }
  return team === "hider"
    ? { pos, energy: 70, sleepHours: 4, bars: 0, bags: 0 }
    : { pos, energy: 100, sleepHours: 8, bars: 0, bags: 0 };
}

/** Zufällig verteilte Ressourcen-Orte (pro Partie anders). */
export function spawnPois(area: Area, rng: Rng): Poi[] {
  const pois: Poi[] = [];
  const spawn = (kind: Poi["kind"], n: number) => {
    for (let i = 0; i < n; i++) {
      pois.push({ id: `${kind}${i + 1}`, kind, pos: randomPointInCircle(area.center, area.radiusM, rng), taken: false });
    }
  };
  spawn("bar", 14);
  spawn("bag", 6);
  spawn("shelter", 8);
  spawn("camera", 8);
  return pois;
}

export function createGame(rng: Rng, opts: SetupOptions = {}): GameState {
  const area = opts.area ?? DEFAULT_AREA;
  const players: Player[] = [];
  const hiders = opts.hiders ?? 1;
  const seekers = opts.seekers ?? 3;
  const make = (team: Team, i: number, avoid: LngLat[]): Player => {
    const s = spawnPlayer(team, area, rng, avoid);
    return {
      id: `${team === "hider" ? "h" : "s"}${i + 1}`,
      name: `${team === "hider" ? "Versteckt" : "Sucher"} ${i + 1}`,
      team,
      pos: s.pos,
      energy: s.energy,
      sleepHours: s.sleepHours,
      bars: s.bars,
      bags: s.bags,
      status: "free",
    };
  };
  for (let i = 0; i < hiders; i++) players.push(make("hider", i, []));
  const hiderPos = players.map((p) => p.pos);
  for (let i = 0; i < seekers; i++) players.push(make("seeker", i, hiderPos));
  return {
    round: 1,
    maxRounds: opts.maxRounds ?? 14,
    area,
    players,
    pois: spawnPois(area, rng),
    knowledge: {},
    winner: null,
  };
}
