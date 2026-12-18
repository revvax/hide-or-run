import { FALLBACK_WEATHER } from "@/engine/weather";
import type { Weather } from "@/engine/types";

/** Live-Wetter von Open-Meteo (kostenlos, ohne API-Key). Bei Fehlern: Ersatzwetter, klar markiert. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const lat = Number(url.searchParams.get("lat"));
  const lng = Number(url.searchParams.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return Response.json({ error: "lat/lng fehlen" }, { status: 400 });
  }
  try {
    const api = new URL("https://api.open-meteo.com/v1/forecast");
    api.searchParams.set("latitude", lat.toFixed(4));
    api.searchParams.set("longitude", lng.toFixed(4));
    api.searchParams.set("current", "temperature_2m,precipitation,wind_speed_10m");
    api.searchParams.set("wind_speed_unit", "kmh");
    const res = await fetch(api, { signal: AbortSignal.timeout(6000), next: { revalidate: 300 } });
    if (!res.ok) throw new Error(`open-meteo ${res.status}`);
    const j = (await res.json()) as {
      current: { temperature_2m: number; precipitation: number; wind_speed_10m: number };
    };
    const w: Weather = {
      tempC: j.current.temperature_2m,
      precipMm: j.current.precipitation,
      windKmh: j.current.wind_speed_10m,
      source: "live",
    };
    return Response.json(w);
  } catch {
    return Response.json(FALLBACK_WEATHER);
  }
}
