import { describe, expect, it } from "vitest";
import { createRng } from "../rng";
import { offsetM } from "../geo";
import { createGame } from "../setup";
import { planMove, resolveRound } from "../turn";
import { seekerMoves } from "../ai";
import type { GameState, Move, Player, Weather } from "../types";

const CLEAR: Weather = { tempC: 15, precipMm: 0, windKmh: 5 };
const RAIN: Weather = { tempC: 10, precipMm: 3, windKmh: 5 };
const O: [number, number] = [9.99, 53.55];

function base(): GameState {
  const s = createGame(createRng(1), { hiders: 1, seekers: 4 });
  s.pois = [];
  s.players[0].pos = O;
  return s;
}
const idle = (s: GameState): Record<string, Move> =>
  Object.fromEntries(s.players.map((p) => [p.id, { type: "rest" } as Move]));

describe("planMove", () => {
  it("Regen verteuert den Weg (+30 %)", () => {
    const p = base().players[0];
    const m: Move = { type: "walk", path: [offsetM(O, 2000, 0)] };
    const clear = planMove(p, m, CLEAR);
    const rain = planMove(p, m, RAIN);
    expect(rain.energyCost / clear.energyCost).toBeCloseTo(1.3, 2);
  });
  it("zu wenig Energie kürzt den Weg", () => {
    const p: Player = { ...base().players[0], energy: 10 };
    const plan = planMove(p, { type: "walk", path: [offsetM(O, 5000, 0)] }, CLEAR);
    expect(plan.km).toBeCloseTo(2, 1); // 10 Energie / 5 pro km
    expect(plan.energyCost).toBeCloseTo(10, 1);
  });
  it("bei 0 Energie nur 500 m", () => {
    const p: Player = { ...base().players[0], energy: 0 };
    const plan = planMove(p, { type: "walk", path: [offsetM(O, 5000, 0)] }, CLEAR);
    expect(plan.km).toBeCloseTo(0.5, 2);
    expect(plan.energyCost).toBe(0);
  });
});

describe("resolveRound – Begegnungen", () => {
  it("1 Sucher, keine Reserven -> gefangen", () => {
    const s = base();
    s.players = s.players.slice(0, 2);
    s.players[0].sleepHours = 0;
    s.players[1].pos = offsetM(O, 20, 0);
    const { state } = resolveRound(s, idle(s), CLEAR, createRng(1));
    expect(state.players[0].status).toBe("caught");
    expect(state.winner).toBe("seekers");
  });
  it("1 Sucher, 3 Reserven -> Flucht, 3 Reserven weg", () => {
    const s = base();
    s.players = s.players.slice(0, 2);
    Object.assign(s.players[0], { bars: 1, sleepHours: 8 });
    s.players[1].pos = offsetM(O, 20, 0);
    const { state, events } = resolveRound(s, idle(s), CLEAR, createRng(1));
    expect(state.players[0].status).toBe("free");
    expect(reservesOf(state.players[0])).toBe(0);
    expect(events.some((e) => e.kind === "escaped")).toBe(true);
  });
  it("4 Sucher -> gefangen trotz voller Reserven", () => {
    const s = base();
    Object.assign(s.players[0], { bars: 5, sleepHours: 12 });
    s.players.slice(1).forEach((p) => (p.pos = offsetM(O, 10, 0)));
    const { state } = resolveRound(s, idle(s), CLEAR, createRng(1));
    expect(state.players[0].status).toBe("caught");
  });
  it("2 Sucher -> Showdown, Reserven verfallen", () => {
    const s = base();
    s.players = s.players.slice(0, 3);
    Object.assign(s.players[0], { bars: 2, sleepHours: 8 });
    s.players.slice(1).forEach((p) => (p.pos = offsetM(O, 10, 0)));
    const { state, events } = resolveRound(s, idle(s), CLEAR, createRng(3));
    expect(events.some((e) => e.kind === "showdown")).toBe(true);
    expect(state.players[0].bars).toBe(0);
    expect(state.players[0].sleepHours).toBe(0);
  });
  it("kreuzende Strecken im selben Zeitfenster führen zur Begegnung", () => {
    const s = base();
    s.players = s.players.slice(0, 2);
    s.players[0].sleepHours = 0;
    s.players[1].pos = offsetM(O, 2000, 0);
    const moves: Record<string, Move> = {
      h1: { type: "walk", path: [offsetM(O, 2000, 0)] },
      s1: { type: "walk", path: [O] },
    };
    const { state } = resolveRound(s, moves, CLEAR, createRng(1));
    expect(state.players[0].status).toBe("caught");
  });
  it("weit entfernte Sucher fangen nicht", () => {
    const s = base();
    s.players = s.players.slice(0, 2);
    s.players[1].pos = offsetM(O, 3000, 0);
    const { state } = resolveRound(s, idle(s), CLEAR, createRng(1));
    expect(state.players[0].status).toBe("free");
  });
});

describe("resolveRound – Ressourcen & Hinweise", () => {
  it("sammelt Riegel entlang der Route ein", () => {
    const s = base();
    s.pois = [{ id: "bar1", kind: "bar", pos: offsetM(O, 1000, 20), taken: false }];
    const moves = { ...idle(s), h1: { type: "walk", path: [offsetM(O, 2000, 0)] } as Move };
    const { state } = resolveRound(s, moves, CLEAR, createRng(1));
    expect(state.players[0].bars).toBe(1);
    expect(state.pois[0].taken).toBe(true);
  });
  it("Kamera erzeugt Sichtung nur fürs Such-Team", () => {
    const s = base();
    s.pois = [{ id: "camera1", kind: "camera", pos: offsetM(O, 1000, 30), taken: false }];
    const moves = { ...idle(s), h1: { type: "walk", path: [offsetM(O, 2000, 0)] } as Move };
    const { events } = resolveRound(s, moves, CLEAR, createRng(1));
    const sighting = events.find((e) => e.kind === "sighting");
    expect(sighting?.visibleTo).toBe("seeker");
  });
  it("Schlafen im Unterschlupf gibt 8 h, im Schlafsack 6 h (bei Regen weniger Energie)", () => {
    const s = base();
    s.players = s.players.slice(0, 1);
    s.pois = [{ id: "shelter1", kind: "shelter", pos: O, taken: false }];
    s.players[0].sleepHours = 0;
    s.players[0].energy = 20;
    const a = resolveRound(s, { h1: { type: "sleep" } }, CLEAR, createRng(1)).state.players[0];
    expect(a.sleepHours).toBe(8);
    expect(a.energy).toBe(60);

    const s2 = base();
    s2.players = s2.players.slice(0, 1);
    Object.assign(s2.players[0], { sleepHours: 0, energy: 20, bags: 1 });
    const b = resolveRound(s2, { h1: { type: "sleep" } }, RAIN, createRng(1)).state.players[0];
    expect(b.sleepHours).toBe(6);
    expect(b.bags).toBe(0);
    expect(b.energy).toBe(40);
  });
  it("jede Runde ein Ping mit 1000 m Radius", () => {
    const s = base();
    s.players = s.players.slice(0, 2);
    s.players[1].pos = offsetM(O, 5000, 0);
    const { state, events } = resolveRound(s, idle(s), CLEAR, createRng(1));
    const ping = events.find((e) => e.kind === "ping");
    expect(ping?.radiusM).toBe(1000);
    expect(state.knowledge.h1.radiusM).toBe(1000);
  });
  it("Sieg der Versteckten nach der letzten Runde", () => {
    const s = base();
    s.maxRounds = 1;
    s.players = s.players.slice(0, 2);
    s.players[1].pos = offsetM(O, 5000, 0);
    const { state } = resolveRound(s, idle(s), CLEAR, createRng(1));
    expect(state.winner).toBe("hiders");
  });
});

describe("Sucher-KI & komplette Partie", () => {
  it("spielt eine ganze Partie ohne Fehler bis zum Ende", () => {
    let s = createGame(createRng(7), { maxRounds: 14 });
    const rng = createRng(8);
    let guard = 0;
    while (!s.winner && guard++ < 50) {
      const moves = { ...seekerMoves(s, rng), h1: { type: "rest" } as Move };
      s = resolveRound(s, moves, CLEAR, rng).state;
    }
    expect(s.winner).not.toBeNull();
  });
});

function reservesOf(p: Player) {
  return p.bars + Math.floor(p.sleepHours / 4);
}
