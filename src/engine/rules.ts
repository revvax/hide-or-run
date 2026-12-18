import type { Choice, Player, Rng } from "./types";

export const SLEEP_UNIT_HOURS = 4;
export const ESCAPE_COST = 3;

export function sleepUnits(hours: number): number {
  return Math.floor(hours / SLEEP_UNIT_HOURS);
}

/** Ressourcen für die Flucht: Energieriegel + volle Schlaf-Einheiten (4 h). */
export function reserves(p: Pick<Player, "bars" | "sleepHours">): number {
  return p.bars + sleepUnits(p.sleepHours);
}

export type EncounterResult =
  | { result: "none" }
  | { result: "caught" }
  | { result: "escaped"; spend: number }
  | { result: "showdown"; winsNeeded: number };

/**
 * Begegnung eines Versteckten mit n Suchern:
 *  - 0: nichts
 *  - 1: Flucht, wenn Ressourcen >= 3 (kostet 3), sonst gefangen
 *  - 2 oder 3: alle Ressourcen verfallen, Showdown (n-1 Siege nötig)
 *  - >3: gefangen
 */
export function resolveEncounter(seekerCount: number, res: number): EncounterResult {
  if (seekerCount <= 0) return { result: "none" };
  if (seekerCount > 3) return { result: "caught" };
  if (seekerCount >= 2) return { result: "showdown", winsNeeded: seekerCount - 1 };
  return res >= ESCAPE_COST
    ? { result: "escaped", spend: ESCAPE_COST }
    : { result: "caught" };
}

/** Gibt `amount` Einheiten aus: erst Riegel, dann Schlaf in 4-h-Schritten. */
export function spendReserves(p: Player, amount: number): void {
  let left = amount;
  const fromBars = Math.min(p.bars, left);
  p.bars -= fromBars;
  left -= fromBars;
  if (left > 0) p.sleepHours = Math.max(0, p.sleepHours - left * SLEEP_UNIT_HOURS);
}

export function burnAllReserves(p: Player): void {
  p.bars = 0;
  p.bags = 0;
  p.sleepHours = 0;
}

const BEATS: Record<Choice, Choice> = {
  sprint: "distract",
  distract: "hide",
  hide: "sprint",
};

export function duel(hider: Choice, seekers: Choice): "hider" | "seekers" | "tie" {
  if (hider === seekers) return "tie";
  return BEATS[hider] === seekers ? "hider" : "seekers";
}

export const CHOICES: Choice[] = ["sprint", "hide", "distract"];

export interface ShowdownRound {
  hider: Choice;
  seekers: Choice;
  winner: "hider" | "seekers" | "tie";
}

/**
 * Bluff-Duell: Der Versteckte braucht `winsNeeded` Siege, bevor er einmal verliert.
 * Gleichstand wird wiederholt. Das Such-Team wählt gemeinsam.
 */
export function runShowdown(
  winsNeeded: number,
  hiderChoice: Choice | undefined,
  rng: Rng,
): { hiderWins: boolean; rounds: ShowdownRound[] } {
  const rounds: ShowdownRound[] = [];
  let wins = 0;
  for (let i = 0; i < 60; i++) {
    const h = hiderChoice ?? CHOICES[Math.floor(rng() * 3)];
    const s = CHOICES[Math.floor(rng() * 3)];
    const winner = duel(h, s);
    rounds.push({ hider: h, seekers: s, winner });
    if (winner === "seekers") return { hiderWins: false, rounds };
    if (winner === "hider" && ++wins >= winsNeeded) return { hiderWins: true, rounds };
  }
  return { hiderWins: false, rounds };
}
