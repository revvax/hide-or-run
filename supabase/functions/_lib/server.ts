// Gemeinsamer Code der Edge Functions (Deno). Wird mit der Engine zu einer Datei gebündelt.
import { createClient } from "npm:@supabase/supabase-js@2";
import { FALLBACK_WEATHER, type LngLat, type Weather } from "../../../src/engine/index";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function adminClient() {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Kryptografischer Zufall (0 <= x < 1): Startpositionen, Pings und Showdowns sind nicht vorhersagbar. */
export function secureRng(): () => number {
  const buf = new Uint32Array(2);
  return () => {
    crypto.getRandomValues(buf);
    return buf[0] / 2 ** 32 + buf[1] / 2 ** 64;
  };
}

export type Admin = ReturnType<typeof adminClient>;

export const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export async function userFromRequest(admin: Admin, req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  return error || !data.user ? null : data.user;
}

/** Live-Wetter von Open-Meteo; bei Fehlern das letzte bekannte oder Ersatzwetter. */
export async function fetchWeather(center: LngLat, last?: Weather | null): Promise<Weather> {
  try {
    const u = new URL("https://api.open-meteo.com/v1/forecast");
    u.searchParams.set("latitude", center[1].toFixed(4));
    u.searchParams.set("longitude", center[0].toFixed(4));
    u.searchParams.set("current", "temperature_2m,precipitation,wind_speed_10m");
    u.searchParams.set("wind_speed_unit", "kmh");
    const res = await fetch(u, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(String(res.status));
    const j = await res.json();
    const c = j.current;
    if (![c?.temperature_2m, c?.precipitation, c?.wind_speed_10m].every(Number.isFinite)) throw new Error("bad data");
    return { tempC: c.temperature_2m, precipMm: c.precipitation, windKmh: c.wind_speed_10m, source: "live" };
  } catch {
    return last ?? FALLBACK_WEATHER;
  }
}
