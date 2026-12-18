import { distM, distToPathM, pathLengthM, pointAlong, truncatePath } from "./geo";
import {
  burnAllReserves,
  reserves,
  resolveEncounter,
  runShowdown,
  spendReserves,
} from "./rules";
import type { Choice, GameEvent, GameState, LngLat, Move, Player, Rng, Weather } from "./types";
import {
  BASE_ENERGY_PER_KM,
  WALK_SPEED_M_PER_MIN,
  energyFactor,
  isHarshForSleeping,
} from "./weather";

export const ENCOUNTER_RADIUS_M = 50;
export const PICKUP_RADIUS_M = 50;
export const CAMERA_RADIUS_M = 100;
export const PING_RADIUS_M = 1000;
export const EXHAUSTED_MAX_KM = 0.5;
export const SHELTER_SLEEP_H = 8;
export const BAG_SLEEP_H = 6;
export const MAX_SLEEP_H = 12;
export const ROUND_WINDOW_MIN = 480; // Zeitfenster für Begegnungen (12→20 Uhr)

export interface PlannedMove {
  playerId: string;
  move: Move;
  path: LngLat[]; // leer, wenn der Spieler stehen bleibt
  km: number;
  energyCost: number;
}

/** Kürzt einen Laufzug auf das, was die Energie bei diesem Wetter hergibt. */
export function planMove(p: Player, move: Move, w: Weather): PlannedMove {
  if (move.type !== "walk" || move.path.length === 0) {
    return { playerId: p.id, move, path: [], km: 0, energyCost: 0 };
  }
  const perKm = BASE_ENERGY_PER_KM * energyFactor(w);
  const maxKm = p.energy <= 0 ? EXHAUSTED_MAX_KM : p.energy / perKm;
  const full: LngLat[] = distM(p.pos, move.path[0]) > 1 ? [p.pos, ...move.path] : move.path;
  const path = truncatePath(full, maxKm * 1000);
  const km = pathLengthM(path) / 1000;
  return {
    playerId: p.id,
    move,
    path,
    km,
    energyCost: p.energy <= 0 ? 0 : Math.min(p.energy, km * perKm),
  };
}

function posAt(p: Player, plan: PlannedMove, tMin: number): LngLat {
  return plan.path.length ? pointAlong(plan.path, tMin * WALK_SPEED_M_PER_MIN) : p.pos;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export interface RoundOptions {
  /** Geheime Showdown-Wahl pro Versteckten; sonst zufällig. */
  hiderChoice?: Record<string, Choice>;
}

export function resolveRound(
  prev: GameState,
  moves: Record<string, Move>,
  weather: Weather,
  rng: Rng,
  opts: RoundOptions = {},
): { state: GameState; events: GameEvent[] } {
  const state = structuredClone(prev);
  const events: GameEvent[] = [];
  const round = state.round;
  const push = (e: Omit<GameEvent, "round">) => events.push({ round, ...e });

  if (state.winner) return { state, events };

  const free = state.players.filter((p) => p.status === "free");
  const plans = new Map<string, PlannedMove>();
  const startPos = new Map<string, LngLat>();
  for (const p of free) {
    startPos.set(p.id, p.pos);
    plans.set(p.id, planMove(p, moves[p.id] ?? { type: "rest" }, weather));
  }

  // 1) Energie, Schlaf, Ressourcen einsammeln, Kameras
  for (const p of free) {
    const plan = plans.get(p.id)!;
    if (plan.move.type === "walk") {
      p.energy = clamp(p.energy - plan.energyCost, 0, 100);
      p.sleepHours = Math.max(0, p.sleepHours - 1);
      if (p.team === "hider" && plan.path.length) {
        for (const poi of state.pois) {
          if (poi.taken) continue;
          if (poi.kind === "camera") {
            if (distToPathM(poi.pos, plan.path) <= CAMERA_RADIUS_M) {
              const seen = plan.path.reduce((best, s) =>
                distM(s, poi.pos) < distM(best, poi.pos) ? s : best,
              );
              state.knowledge[p.id] = { pos: seen, radiusM: CAMERA_RADIUS_M, round };
              push({
                kind: "sighting",
                text: `${p.name} wurde von einer Kamera erfasst.`,
                pos: seen,
                radiusM: CAMERA_RADIUS_M,
                visibleTo: "seeker",
              });
            }
          } else if (poi.kind === "bar" || poi.kind === "bag") {
            if (distToPathM(poi.pos, plan.path) <= PICKUP_RADIUS_M) {
              poi.taken = true;
              if (poi.kind === "bar") p.bars += 1;
              else p.bags += 1;
              push({
                kind: "collect",
                text: `${p.name} findet ${poi.kind === "bar" ? "einen Energieriegel" : "einen Schlafsack"}.`,
                pos: poi.pos,
                visibleTo: "hider",
              });
            }
          }
        }
        if (plan.path.length) p.pos = plan.path[plan.path.length - 1];
      } else if (plan.path.length) {
        p.pos = plan.path[plan.path.length - 1];
      }
    } else if (plan.move.type === "rest") {
      p.energy = clamp(p.energy + 10, 0, 100);
    } else {
      const shelter = state.pois.some(
        (q) => q.kind === "shelter" && distM(q.pos, p.pos) <= PICKUP_RADIUS_M,
      );
      if (shelter) {
        p.sleepHours = clamp(p.sleepHours + SHELTER_SLEEP_H, 0, MAX_SLEEP_H);
        p.energy = clamp(p.energy + 40, 0, 100);
        push({ kind: "sleep", text: `${p.name} schläft in einem Unterschlupf.`, visibleTo: "all" });
      } else if (p.bags > 0) {
        p.bags -= 1;
        const harsh = isHarshForSleeping(weather);
        p.sleepHours = clamp(p.sleepHours + BAG_SLEEP_H, 0, MAX_SLEEP_H);
        p.energy = clamp(p.energy + (harsh ? 20 : 40), 0, 100);
        push({
          kind: "sleep",
          text: `${p.name} schläft im Schlafsack${harsh ? " – bei dem Wetter nur unruhig" : ""}.`,
          visibleTo: "all",
        });
      } else {
        p.energy = clamp(p.energy + 10, 0, 100);
        push({
          kind: "info",
          text: `${p.name} findet keinen Schlafplatz und ruht nur kurz.`,
          visibleTo: "all",
        });
      }
    }
  }

  // 2) Begegnungen: gleiches Zeitfenster, Abstand <= 50 m
  const seekers = free.filter((p) => p.team === "seeker");
  for (const h of free.filter((p) => p.team === "hider")) {
    if (h.status !== "free") continue;
    const hp = plans.get(h.id)!;
    let hit: { t: number; count: number; pos: LngLat } | null = null;
    for (let t = 0; t <= ROUND_WINDOW_MIN && !hit; t++) {
      const hpos = posAt({ ...h, pos: startPos.get(h.id)! }, hp, t);
      let count = 0;
      for (const s of seekers) {
        const sp = posAt({ ...s, pos: startPos.get(s.id)! }, plans.get(s.id)!, t);
        if (distM(hpos, sp) <= ENCOUNTER_RADIUS_M) count++;
      }
      if (count > 0) hit = { t, count, pos: hpos };
    }
    if (!hit) continue;

    const outcome = resolveEncounter(hit.count, reserves(h));
    push({
      kind: "encounter",
      text: `${h.name} trifft auf ${hit.count} Sucher.`,
      pos: hit.pos,
      visibleTo: "all",
    });
    const catchPlayer = (why: string) => {
      h.status = "caught";
      h.pos = hit!.pos;
      push({ kind: "caught", text: `${h.name} ist gefangen – ${why}`, pos: hit!.pos, visibleTo: "all" });
    };
    if (outcome.result === "caught") {
      catchPlayer(hit.count > 3 ? "Übermacht." : "keine Reserven zur Flucht.");
    } else if (outcome.result === "escaped") {
      spendReserves(h, outcome.spend);
      push({
        kind: "escaped",
        text: `${h.name} entkommt und gibt ${outcome.spend} Ressourcen aus.`,
        pos: hit.pos,
        visibleTo: "all",
      });
    } else if (outcome.result === "showdown") {
      burnAllReserves(h);
      const res = runShowdown(outcome.winsNeeded, opts.hiderChoice?.[h.id], rng);
      const log = res.rounds.map((r) => `${r.hider}↔${r.seekers}`).join(", ");
      push({
        kind: "showdown",
        text: `Showdown (${outcome.winsNeeded} Sieg${outcome.winsNeeded > 1 ? "e" : ""} nötig): ${log}`,
        pos: hit.pos,
        visibleTo: "all",
      });
      if (res.hiderWins) {
        push({ kind: "escaped", text: `${h.name} gewinnt den Showdown und entkommt.`, visibleTo: "all" });
      } else {
        catchPlayer("Showdown verloren.");
      }
    }
  }

  // 3) Pings jede Runde: wahrer Standort liegt irgendwo im Kreis
  for (const h of state.players.filter((p) => p.team === "hider" && p.status === "free")) {
    const r = PING_RADIUS_M;
    const ang = rng() * Math.PI * 2;
    const dist = r * 0.8 * Math.sqrt(rng());
    const center: LngLat = [
      h.pos[0] - (dist * Math.cos(ang)) / (111320 * Math.cos((h.pos[1] * Math.PI) / 180)),
      h.pos[1] - (dist * Math.sin(ang)) / 110574,
    ];
    state.knowledge[h.id] = { pos: center, radiusM: r, round };
    push({
      kind: "ping",
      text: `Ping: ${h.name} befindet sich im Umkreis von ${r} m.`,
      pos: center,
      radiusM: r,
      visibleTo: "seeker",
    });
  }

  // 4) Rundenende
  const hidersLeft = state.players.some((p) => p.team === "hider" && p.status === "free");
  if (!hidersLeft) state.winner = "seekers";
  state.round += 1;
  if (!state.winner && state.round > state.maxRounds) state.winner = "hiders";
  return { state, events };
}

