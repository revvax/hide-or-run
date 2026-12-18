import { randomPointInCircle } from "./geo";
import type { Area, GameState, LngLat, Player, Poi, Rng } from "./types";

export const HAMBURG_CENTER: LngLat = [9.9937, 53.5511];
export const DEFAULT_AREA: Area = { center: [9.985, 53.555], radiusM: 3500 };

export interface SetupOptions {
  area?: Area;
  hiders?: number;
  seekers?: number;
  maxRounds?: number;
}

export function createGame(rng: Rng, opts: SetupOptions = {}): GameState {
  const area = opts.area ?? DEFAULT_AREA;
  const players: Player[] = [];
  const hiders = opts.hiders ?? 1;
  const seekers = opts.seekers ?? 3;
  for (let i = 0; i < hiders; i++) {
    players.push({
      id: `h${i + 1}`,
      name: `Versteckt ${i + 1}`,
      team: "hider",
      pos: randomPointInCircle(area.center, area.radiusM * 0.5, rng),
      energy: 70, // Start „knapp“
      sleepHours: 4,
      bars: 0,
      bags: 0,
      status: "free",
    });
  }
  for (let i = 0; i < seekers; i++) {
    players.push({
      id: `s${i + 1}`,
      name: `Sucher ${i + 1}`,
      team: "seeker",
      pos: randomPointInCircle(area.center, area.radiusM, rng),
      energy: 100,
      sleepHours: 8,
      bars: 0,
      bags: 0,
      status: "free",
    });
  }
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
  return {
    round: 1,
    maxRounds: opts.maxRounds ?? 14,
    area,
    players,
    pois,
    knowledge: {},
    winner: null,
  };
}

