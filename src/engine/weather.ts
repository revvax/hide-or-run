import type { Weather } from "./types";

export const BASE_ENERGY_PER_KM = 5;
export const WALK_SPEED_M_PER_MIN = (5 * 1000) / 60; // 5 km/h

export function isRainy(w: Weather): boolean {
  return w.precipMm >= 0.5;
}

/** Multiplikator auf den Energieverbrauch beim Laufen. */
export function energyFactor(w: Weather): number {
  let f = 1;
  if (isRainy(w)) f += 0.3;
  if (w.tempC < 0) f += 0.4;
  else if (w.tempC < 5) f += 0.15;
  if (w.tempC > 30) f += 0.3;
  if (w.windKmh > 40) f += 0.2;
  return Math.round(f * 100) / 100;
}

/** Schlecht zum Draußenschlafen (Schlafsack ohne Dach über dem Kopf). */
export function isHarshForSleeping(w: Weather): boolean {
  return isRainy(w) || w.tempC < 5;
}

export const FALLBACK_WEATHER: Weather = {
  tempC: 8,
  precipMm: 0,
  windKmh: 15,
  source: "fallback",
};
