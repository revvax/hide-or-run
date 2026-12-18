import type { LngLat, Rng } from "./types";

const R = 6371008.8;
const rad = Math.PI / 180;

export function distM(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathLengthM(path: LngLat[]): number {
  let sum = 0;
  for (let i = 1; i < path.length; i++) sum += distM(path[i - 1], path[i]);
  return sum;
}

function lerp(a: LngLat, b: LngLat, t: number): LngLat {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Punkt nach `m` Metern entlang des Pfades (am Ende: Endpunkt). */
export function pointAlong(path: LngLat[], m: number): LngLat {
  if (path.length === 0) throw new Error("empty path");
  if (m <= 0) return path[0];
  let left = m;
  for (let i = 1; i < path.length; i++) {
    const seg = distM(path[i - 1], path[i]);
    if (left <= seg) return seg === 0 ? path[i] : lerp(path[i - 1], path[i], left / seg);
    left -= seg;
  }
  return path[path.length - 1];
}

/** Kürzt den Pfad auf höchstens `maxM` Meter. */
export function truncatePath(path: LngLat[], maxM: number): LngLat[] {
  if (path.length < 2) return path;
  const out: LngLat[] = [path[0]];
  let left = Math.max(0, maxM);
  for (let i = 1; i < path.length; i++) {
    const seg = distM(path[i - 1], path[i]);
    if (left >= seg) {
      out.push(path[i]);
      left -= seg;
    } else {
      if (left > 0 && seg > 0) out.push(lerp(path[i - 1], path[i], left / seg));
      break;
    }
  }
  return out;
}

/** Tastet den Pfad alle `stepM` Meter ab (inkl. Endpunkt). */
export function samplePath(path: LngLat[], stepM = 25): LngLat[] {
  const total = pathLengthM(path);
  if (path.length === 0) return [];
  if (total === 0) return [path[0]];
  const pts: LngLat[] = [];
  for (let m = 0; m < total; m += stepM) pts.push(pointAlong(path, m));
  pts.push(path[path.length - 1]);
  return pts;
}

/** Kleinster Abstand eines Punktes zu einem Pfad (per Abtastung, Genauigkeit ~stepM/2). */
export function distToPathM(p: LngLat, path: LngLat[], stepM = 20): number {
  let best = Infinity;
  for (const s of samplePath(path, stepM)) best = Math.min(best, distM(p, s));
  return best;
}

export function offsetM(p: LngLat, eastM: number, northM: number): LngLat {
  return [
    p[0] + eastM / (R * rad * Math.cos(p[1] * rad)),
    p[1] + northM / (R * rad),
  ];
}

export function randomPointInCircle(center: LngLat, radiusM: number, rng: Rng): LngLat {
  const r = radiusM * Math.sqrt(rng());
  const a = rng() * Math.PI * 2;
  return offsetM(center, r * Math.cos(a), r * Math.sin(a));
}
