import { distM, randomPointInCircle, truncatePath } from "./geo";
import type { GameState, Move, Player, Rng } from "./types";

/** Einfache Sucher-KI: läuft auf den zuletzt bekannten Standort eines Versteckten zu. */
export function seekerMove(state: GameState, seeker: Player, index: number, rng: Rng): Move {
  if (seeker.energy < 25) return { type: "rest" };
  const hiders = state.players.filter((p) => p.team === "hider" && p.status === "free");
  if (hiders.length === 0) return { type: "rest" };
  const hider = hiders[index % hiders.length];
  const k = state.knowledge[hider.id];
  const target = k
    ? randomPointInCircle(k.pos, k.radiusM * 0.5, rng)
    : randomPointInCircle(state.area.center, state.area.radiusM, rng);
  const path = truncatePath([seeker.pos, target], 5000);
  if (distM(path[0], path[path.length - 1]) < 30) return { type: "rest" };
  return { type: "walk", path: path.slice(1) };
}

export function seekerMoves(state: GameState, rng: Rng): Record<string, Move> {
  const out: Record<string, Move> = {};
  state.players
    .filter((p) => p.team === "seeker" && p.status === "free")
    .forEach((s, i) => {
      out[s.id] = seekerMove(state, s, i, rng);
    });
  return out;
}
