import { describe, expect, it } from "vitest";
import { createRng } from "../rng";
import {
  burnAllReserves,
  duel,
  reserves,
  resolveEncounter,
  runShowdown,
  spendReserves,
} from "../rules";
import type { Player } from "../types";

const hider = (over: Partial<Player> = {}): Player => ({
  id: "h1", name: "H", team: "hider", pos: [0, 0],
  energy: 100, sleepHours: 0, bars: 0, bags: 0, status: "free", ...over,
});

describe("Ressourcen", () => {
  it("zählt Riegel + volle 4-h-Schlafeinheiten", () => {
    expect(reserves({ bars: 1, sleepHours: 8 })).toBe(3);
    expect(reserves({ bars: 0, sleepHours: 7.9 })).toBe(1);
  });
  it("gibt erst Riegel, dann Schlaf aus", () => {
    const p = hider({ bars: 1, sleepHours: 8 });
    spendReserves(p, 2);
    expect(p.bars).toBe(0);
    expect(p.sleepHours).toBe(4);
  });
  it("Showdown verbrennt alles", () => {
    const p = hider({ bars: 2, bags: 1, sleepHours: 8 });
    burnAllReserves(p);
    expect([p.bars, p.bags, p.sleepHours]).toEqual([0, 0, 0]);
  });
});

describe("Begegnungsregeln", () => {
  it("0 Sucher: nichts", () => expect(resolveEncounter(0, 5).result).toBe("none"));
  it("1 Sucher: Flucht ab 3 Ressourcen, kostet 3", () => {
    expect(resolveEncounter(1, 3)).toEqual({ result: "escaped", spend: 3 });
    expect(resolveEncounter(1, 2).result).toBe("caught");
  });
  it("2 Sucher: Showdown mit 1 Sieg", () =>
    expect(resolveEncounter(2, 9)).toEqual({ result: "showdown", winsNeeded: 1 }));
  it("3 Sucher: Showdown mit 2 Siegen", () =>
    expect(resolveEncounter(3, 0)).toEqual({ result: "showdown", winsNeeded: 2 }));
  it("mehr als 3 Sucher: gefangen, egal wie viele Reserven", () =>
    expect(resolveEncounter(4, 99).result).toBe("caught"));
});

describe("Bluff-Duell", () => {
  it("Sprint > Ablenken > Verstecken > Sprint", () => {
    expect(duel("sprint", "distract")).toBe("hider");
    expect(duel("distract", "hide")).toBe("hider");
    expect(duel("hide", "sprint")).toBe("hider");
    expect(duel("sprint", "hide")).toBe("seekers");
    expect(duel("hide", "hide")).toBe("tie");
  });
  it("endet immer mit Sieg oder Niederlage und ist reproduzierbar", () => {
    const a = runShowdown(2, undefined, createRng(1));
    const b = runShowdown(2, undefined, createRng(1));
    expect(a).toEqual(b);
    expect(a.rounds.length).toBeGreaterThan(0);
  });
  it("Siegquote bei 1 Sieg ~50 %, bei 2 Siegen ~25 %", () => {
    const rng = createRng(42);
    const n = 4000;
    let one = 0, two = 0;
    for (let i = 0; i < n; i++) {
      if (runShowdown(1, "sprint", rng).hiderWins) one++;
      if (runShowdown(2, "sprint", rng).hiderWins) two++;
    }
    expect(one / n).toBeGreaterThan(0.45);
    expect(one / n).toBeLessThan(0.55);
    expect(two / n).toBeGreaterThan(0.2);
    expect(two / n).toBeLessThan(0.3);
  });
});
