import { distM, distToPathM, pathLengthM, samplePath, skipPath, truncatePath } from "./geo";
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
  // Mindestens 500 m pro Zug, auch bei wenig Restenergie (nie weniger als bei 0 Energie).
  const maxKm = Math.max(EXHAUSTED_MAX_KM, p.energy / perKm);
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

// Begegnungen werden auf einem 10-s-Raster als kleinster Abstand zwischen zwei
// Abtastpunkten geprüft; so entgeht kein Treffer, nur weil er zwischen zwei Messungen liegt.
const TRACK_STEP_MIN = 1 / 6;
const TRACK_STEPS = Math.round(ROUND_WINDOW_MIN / TRACK_STEP_MIN);
const M_PER_DEG = (6371008.8 * Math.PI) / 180;

interface Track {
  xs: Float64Array; // lng je Zeitschritt
  ys: Float64Array; // lat je Zeitschritt
}

/** Position eines Spielers zu jedem Zeitschritt der Runde (stehend: konstant). */
function buildTrack(start: LngLat, path: LngLat[]): Track {
  const xs = new Float64Array(TRACK_STEPS + 1);
  const ys = new Float64Array(TRACK_STEPS + 1);
  if (path.length === 0) {
    xs.fill(start[0]);
    ys.fill(start[1]);
    return { xs, ys };
  }
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + distM(path[i - 1], path[i]));
  let j = 1;
  for (let i = 0; i <= TRACK_STEPS; i++) {
    const m = i * TRACK_STEP_MIN * WALK_SPEED_M_PER_MIN;
    while (j < path.length - 1 && cum[j] < m) j++;
    let x = path[path.length - 1][0];
    let y = path[path.length - 1][1];
    if (path.length > 1 && m < cum[path.length - 1]) {
      const seg = cum[j] - cum[j - 1];
      const t = seg === 0 ? 1 : Math.max(0, Math.min(1, (m - cum[j - 1]) / seg));
      x = path[j - 1][0] + (path[j][0] - path[j - 1][0]) * t;
      y = path[j - 1][1] + (path[j][1] - path[j - 1][1]) * t;
    }
    xs[i] = x;
    ys[i] = y;
  }
  return { xs, ys };
}

/** Anteil f (0..1) der Annäherung im Intervall [i, i+1], falls der Mindestabstand <= Radius ist. */
function approach(h: Track, s: Track, i: number, kx: number): { f: number; d: number } | null {
  const x0 = (h.xs[i] - s.xs[i]) * kx, y0 = (h.ys[i] - s.ys[i]) * M_PER_DEG;
  const dx = (h.xs[i + 1] - s.xs[i + 1]) * kx - x0, dy = (h.ys[i + 1] - s.ys[i + 1]) * M_PER_DEG - y0;
  const len2 = dx * dx + dy * dy;
  const f = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(x0 * dx + y0 * dy) / len2));
  const d = Math.hypot(x0 + f * dx, y0 + f * dy);
  return d <= ENCOUNTER_RADIUS_M ? { f, d } : null;
}

interface Contact { tMin: number; count: number; pos: LngLat }

/** Erster Kontakt eines Versteckten mit Suchern (gleiches Zeitfenster, Abstand <= 50 m). */
function findContact(h: Track, seekers: Track[]): Contact | null {
  if (seekers.length === 0) return null;
  const kx = M_PER_DEG * Math.cos((h.ys[0] * Math.PI) / 180);
  for (let i = 0; i < TRACK_STEPS; i++) {
    let count = 0;
    let best: { f: number; d: number } | null = null;
    for (const s of seekers) {
      const a = approach(h, s, i, kx);
      if (!a) continue;
      count++;
      if (!best || a.d < best.d) best = a;
    }
    if (best) {
      const f = best.f;
      return {
        tMin: (i + f) * TRACK_STEP_MIN,
        count,
        pos: [h.xs[i] + (h.xs[i + 1] - h.xs[i]) * f, h.ys[i] + (h.ys[i + 1] - h.ys[i]) * f],
      };
    }
  }
  return null;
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

  // 1) Verstecken, Ruhen, Schlafen: gilt sofort (Laufen wird auf der Zeitachse ausgewertet)
  for (const p of free) {
    const plan = plans.get(p.id)!;
    if (plan.move.type === "rest") {
      p.energy = clamp(p.energy + 10, 0, 100);
    } else if (plan.move.type === "sleep") {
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

  // Ressourcen und Kameras entlang eines Wegstücks (nur Versteckte sammeln)
  const collectAlong = (p: Player, part: LngLat[]) => {
    if (part.length === 0) return;
    for (const poi of state.pois) {
      if (poi.taken) continue;
      if (poi.kind === "camera") {
        if (distToPathM(poi.pos, part) <= CAMERA_RADIUS_M) {
          // Stelle der Route, die der Kamera am nächsten kam
          const seen = samplePath(part, 10).reduce((best, q) =>
            distM(q, poi.pos) < distM(best, poi.pos) ? q : best,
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
        if (distToPathM(poi.pos, part) <= PICKUP_RADIUS_M) {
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
  };

  // Kosten und Endposition eines Laufzugs (erst nach der Begegnung, nur wer frei bleibt)
  const finishWalk = (p: Player) => {
    const plan = plans.get(p.id)!;
    if (plan.move.type !== "walk" || plan.path.length === 0) return;
    p.energy = clamp(p.energy - plan.energyCost, 0, 100);
    if (plan.km > 0) p.sleepHours = Math.max(0, p.sleepHours - 1);
    p.pos = plan.path[plan.path.length - 1];
  };

  // 2) Begegnungen auf der Zeitachse: gleiches Zeitfenster, Abstand <= 50 m.
  //    Es zählt, was der Versteckte bis zum Kontakt eingesammelt hat; den Rest der Route
  //    legt nur zurück, wer entkommt.
  const tracks = new Map<string, Track>();
  for (const p of free) tracks.set(p.id, buildTrack(startPos.get(p.id)!, plans.get(p.id)!.path));
  const seekers = free.filter((p) => p.team === "seeker");
  const seekerTracks = seekers.map((s) => tracks.get(s.id)!);

  for (const h of free.filter((p) => p.team === "hider")) {
    const plan = plans.get(h.id)!;
    const walking = plan.move.type === "walk" && plan.path.length > 0;
    const hit = findContact(tracks.get(h.id)!, seekerTracks);
    const totalM = pathLengthM(plan.path);
    const hitM = hit ? Math.min(totalM, hit.tMin * WALK_SPEED_M_PER_MIN) : totalM;

    if (walking) collectAlong(h, truncatePath(plan.path, hitM));
    if (!hit) {
      finishWalk(h);
      continue;
    }

    const outcome = resolveEncounter(hit.count, reserves(h));
    push({
      kind: "encounter",
      text: `${h.name} trifft auf ${hit.count} Sucher.`,
      pos: hit.pos,
      visibleTo: "all",
    });
    const catchPlayer = (why: string) => {
      h.status = "caught";
      h.pos = hit.pos;
      push({ kind: "caught", text: `${h.name} ist gefangen – ${why}`, pos: hit.pos, visibleTo: "all" });
    };
    let free_ = true;
    if (outcome.result === "caught") {
      catchPlayer(hit.count > 3 ? "Übermacht." : "keine Reserven zur Flucht.");
      free_ = false;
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
        free_ = false;
      }
    }
    if (free_) {
      if (walking) collectAlong(h, skipPath(plan.path, hitM));
      finishWalk(h);
    }
  }
  for (const s of seekers) finishWalk(s);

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

