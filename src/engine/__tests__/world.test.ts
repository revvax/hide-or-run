import { describe, expect, it } from "vitest";
import { distM, offsetM, pathLengthM, truncatePath } from "../geo";
import { nextRoundTime } from "../schedule";
import { energyFactor } from "../weather";

describe("Geo", () => {
  it("offsetM und distM sind konsistent", () => {
    const a: [number, number] = [9.99, 53.55];
    expect(distM(a, offsetM(a, 300, 400))).toBeCloseTo(500, -1);
  });
  it("truncatePath kürzt auf die gewünschte Länge", () => {
    const a: [number, number] = [9.99, 53.55];
    const p = truncatePath([a, offsetM(a, 2000, 0)], 800);
    expect(pathLengthM(p)).toBeCloseTo(800, -1);
  });
});

describe("Wetter", () => {
  it("klar & mild = 1.0", () =>
    expect(energyFactor({ tempC: 15, precipMm: 0, windKmh: 10 })).toBe(1));
  it("Regen +30 %, Frost +40 %, Sturm +20 %", () => {
    expect(energyFactor({ tempC: 15, precipMm: 2, windKmh: 10 })).toBe(1.3);
    expect(energyFactor({ tempC: -2, precipMm: 0, windKmh: 10 })).toBe(1.4);
    expect(energyFactor({ tempC: 15, precipMm: 0, windKmh: 50 })).toBe(1.2);
  });
  it("Hitze über 30 °C +30 %", () =>
    expect(energyFactor({ tempC: 33, precipMm: 0, windKmh: 5 })).toBe(1.3));
});

describe("Rundenzeiten (Europe/Berlin)", () => {
  it("Winter: 10:30 Berlin -> 12:00 Berlin (11:00 UTC)", () =>
    expect(nextRoundTime(new Date("2026-12-18T09:30:00Z")).toISOString()).toBe("2026-12-18T11:00:00.000Z"));
  it("nach 12:00 kommt 20:00", () =>
    expect(nextRoundTime(new Date("2026-12-18T11:00:00Z")).toISOString()).toBe("2026-12-18T19:00:00.000Z"));
  it("nach 20:00 kommt 12:00 am Folgetag", () =>
    expect(nextRoundTime(new Date("2026-12-18T19:00:00Z")).toISOString()).toBe("2026-12-19T11:00:00.000Z"));
  it("Sommerzeit: 12:00 Berlin = 10:00 UTC", () =>
    expect(nextRoundTime(new Date("2026-07-01T05:00:00Z")).toISOString()).toBe("2026-07-01T10:00:00.000Z"));
});
