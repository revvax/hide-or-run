"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import {
  BASE_ENERGY_PER_KM,
  PING_RADIUS_M,
  TIME_ZONE,
  createGame,
  createRng,
  energyFactor,
  FALLBACK_WEATHER,
  nextRoundTime,
  offsetM,
  planMove,
  reserves,
  resolveRound,
  seekerMoves,
  type Choice,
  type Rng,
  type GameEvent,
  type GameState,
  type LngLat,
  type Weather,
} from "@/engine";

type Mode = "walk" | "rest" | "sleep";

function circle(center: LngLat, radiusM: number): LngLat[] {
  const pts: LngLat[] = [];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    pts.push(offsetM(center, radiusM * Math.cos(a), radiusM * Math.sin(a)));
  }
  return pts;
}

const EMPTY = { type: "FeatureCollection", features: [] } as const;

export default function Game() {
  const [seed, setSeed] = useState(() => Date.now() % 100000);
  const rngRef = useRef<Rng | null>(null);
  const [game, setGame] = useState<GameState>(() => createGame(createRng(seed)));
  const [log, setLog] = useState<GameEvent[]>([]);
  const [weather, setWeather] = useState<Weather>(FALLBACK_WEATHER);
  const [mode, setMode] = useState<Mode>("walk");
  const [waypoints, setWaypoints] = useState<LngLat[]>([]);
  const [snapped, setSnapped] = useState<LngLat[] | null>(null);
  const [choice, setChoice] = useState<Choice>("sprint");
  const [debug, setDebug] = useState(false);
  const [next, setNext] = useState<string>("");
  const [busy, setBusy] = useState(false);

  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const hider = game.players.find((p) => p.team === "hider")!;

  // Live-Wetter am Standort des Spielers
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/weather?lat=${game.area.center[1]}&lng=${game.area.center[0]}`)
      .then((r) => r.json())
      .then((w: Weather) => !cancelled && setWeather(w))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [game.area.center, game.round]);

  useEffect(() => {
    const t = setTimeout(() => {
      const d = nextRoundTime(new Date());
      setNext(
        d.toLocaleString("de-DE", { timeZone: TIME_ZONE, weekday: "short", hour: "2-digit", minute: "2-digit" }) + " Uhr",
      );
    }, 0);
    return () => clearTimeout(t);
  }, [game.round]);

  // Karte
  useEffect(() => {
    let map: MlMap | undefined;
    let disposed = false;
    (async () => {
      const maplibre = await import("maplibre-gl");
      if (disposed || !mapEl.current) return;
      maplibre.setWorkerUrl(new URL("/maplibre/maplibre-gl-worker.mjs", window.location.origin).href);
      map = new maplibre.Map({
        container: mapEl.current,
        center: game.area.center,
        zoom: 12.3,
        style: {
          version: 8,
          sources: {
            osm: {
              type: "raster",
              tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
              tileSize: 256,
              attribution: "© OpenStreetMap-Mitwirkende",
            },
          },
          layers: [{ id: "osm", type: "raster", source: "osm" }],
        },
      });
      map.on("load", () => {
        if (!map) return;
        for (const id of ["area", "pings", "route", "pois", "players", "waypoints"]) {
          map.addSource(id, { type: "geojson", data: EMPTY as never });
        }
        map.addLayer({ id: "area", type: "line", source: "area", paint: { "line-color": "#0ea5e9", "line-width": 2, "line-dasharray": [2, 2] } });
        map.addLayer({ id: "pings", type: "fill", source: "pings", paint: { "fill-color": "#ef4444", "fill-opacity": 0.15 } });
        map.addLayer({ id: "route", type: "line", source: "route", paint: { "line-color": "#22c55e", "line-width": 5 } });
        map.addLayer({
          id: "pois", type: "circle", source: "pois",
          paint: {
            "circle-radius": 7, "circle-stroke-width": 2, "circle-stroke-color": "#fff",
            "circle-color": ["match", ["get", "kind"], "bar", "#f59e0b", "bag", "#a855f7", "shelter", "#3b82f6", "camera", "#111827", "#999"],
          },
        });
        map.addLayer({ id: "waypoints", type: "circle", source: "waypoints", paint: { "circle-radius": 5, "circle-color": "#fff", "circle-stroke-color": "#16a34a", "circle-stroke-width": 3 } });
        map.addLayer({
          id: "players", type: "circle", source: "players",
          paint: {
            "circle-radius": 10, "circle-stroke-width": 3, "circle-stroke-color": "#0f172a",
            "circle-color": ["case", ["==", ["get", "status"], "caught"], "#64748b", ["==", ["get", "team"], "hider"], "#22c55e", "#ef4444"],
          },
        });
        setMapReady(true);
      });
      mapRef.current = map;
    })();
    return () => {
      disposed = true;
      map?.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const plan = useMemo(() => {
    const path = snapped ?? waypoints;
    if (mode !== "walk" || path.length === 0) return null;
    return planMove(hider, { type: "walk", path }, weather);
  }, [mode, snapped, waypoints, hider, weather]);

  // Karte aktualisieren
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const set = (id: string, features: unknown[]) =>
      (map.getSource(id) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features } as never);
    set("area", [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: circle(game.area.center, game.area.radiusM) } }]);
    set("pois", game.pois.filter((p) => !p.taken).map((p) => ({
      type: "Feature", properties: { kind: p.kind }, geometry: { type: "Point", coordinates: p.pos },
    })));
    set("players", game.players
      .filter((p) => p.team === "hider" || debug)
      .map((p) => ({ type: "Feature", properties: { team: p.team, status: p.status }, geometry: { type: "Point", coordinates: p.pos } })));
    set("route", plan && plan.path.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: plan.path } }] : []);
    set("waypoints", waypoints.map((w) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: w } })));
    set("pings", debug
      ? Object.values(game.knowledge).map((k) => ({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [circle(k.pos, k.radiusM)] } }))
      : []);
  }, [game, plan, waypoints, debug, mapReady]);

  // Klick = Wegpunkt
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const onClick = (e: { lngLat: { lng: number; lat: number } }) => {
      if (mode !== "walk" || game.winner || hider.status !== "free") return;
      setSnapped(null);
      setWaypoints((w) => [...w, [e.lngLat.lng, e.lngLat.lat]]);
    };
    map.on("click", onClick);
    return () => void map.off("click", onClick);
  }, [mapReady, mode, game.winner, hider.status]);

  const snap = useCallback(async () => {
    if (waypoints.length === 0) return;
    setBusy(true);
    try {
      const coords = [hider.pos, ...waypoints].map((c) => c.join(",")).join(";");
      const r = await fetch(`https://routing.openstreetmap.de/routed-foot/route/v1/foot/${coords}?overview=full&geometries=geojson`);
      const j = await r.json();
      const line = j.routes?.[0]?.geometry?.coordinates as LngLat[] | undefined;
      if (line?.length) setSnapped(line);
    } catch {
      /* Routing nicht erreichbar: Luftlinie bleibt */
    } finally {
      setBusy(false);
    }
  }, [waypoints, hider.pos]);

  const endRound = useCallback(() => {
    const rng = (rngRef.current ??= createRng(seed + 1));
    const myMove =
      mode === "walk" && (snapped ?? waypoints).length
        ? ({ type: "walk", path: snapped ?? waypoints } as const)
        : mode === "sleep"
          ? ({ type: "sleep" } as const)
          : ({ type: "rest" } as const);
    const moves = { ...seekerMoves(game, rng), [hider.id]: myMove };
    const { state, events } = resolveRound(game, moves, weather, rng, { hiderChoice: { [hider.id]: choice } });
    setGame(state);
    setLog((l) => [...events.filter((e) => debug || e.visibleTo !== "seeker"), ...l].slice(0, 80));
    setWaypoints([]);
    setSnapped(null);
  }, [game, hider.id, mode, snapped, waypoints, weather, choice, debug, seed]);

  const restart = () => {
    const next = Date.now() % 100000;
    setSeed(next);
    rngRef.current = createRng(next + 1);
    setGame(createGame(createRng(next)));
    setLog([]);
    setWaypoints([]);
    setSnapped(null);
  };

  const factor = energyFactor(weather);
  const res = reserves(hider);
  const roundLabel = game.round > game.maxRounds ? game.maxRounds : game.round;

  return (
    <main className="flex h-dvh flex-col md:flex-row">
      <div ref={mapEl} className="min-h-[45%] flex-1" />
      <aside className="flex w-full flex-col gap-3 overflow-y-auto border-t border-slate-800 bg-slate-900 p-4 md:w-96 md:border-l md:border-t-0">
        <header className="flex items-baseline justify-between">
          <h1 className="text-xl font-bold tracking-tight">Hide or Run</h1>
          <span className="text-sm text-slate-400">Hamburg · Runde {roundLabel}/{game.maxRounds}</span>
        </header>

        <section className="rounded-lg bg-slate-800 p-3 text-sm">
          <div className="mb-1 flex justify-between font-medium">
            <span>Wetter {weather.source === "live" ? "(live)" : "(Ersatzwert)"}</span>
            <span>×{factor} Energie/km</span>
          </div>
          <div className="text-slate-300">
            {weather.tempC.toFixed(1)} °C · {weather.precipMm.toFixed(1)} mm · Wind {weather.windKmh.toFixed(0)} km/h
          </div>
          {next && <div className="mt-1 text-xs text-slate-400">Echtbetrieb: nächste Auswertung {next}</div>}
        </section>

        <section className="grid grid-cols-2 gap-2 text-sm">
          <Stat label="Energie" value={`${Math.round(hider.energy)} %`} bar={hider.energy} />
          <Stat label="Schlaf" value={`${hider.sleepHours} h`} bar={(hider.sleepHours / 12) * 100} />
          <Stat label="Riegel" value={String(hider.bars)} />
          <Stat label="Schlafsack" value={String(hider.bags)} />
          <div className="col-span-2 rounded-lg bg-slate-800 p-2 text-center">
            Fluchtreserve: <b className={res >= 3 ? "text-emerald-400" : "text-amber-400"}>{res}</b> / 3 nötig
          </div>
        </section>

        {game.winner ? (
          <div className="rounded-lg bg-indigo-600 p-3 text-center font-semibold">
            {game.winner === "hiders" ? "🎉 Du hast bis zum Ende überlebt!" : "🚨 Du wurdest gefangen."}
            <button onClick={restart} className="mt-2 block w-full rounded bg-white/20 py-2">Neue Partie</button>
          </div>
        ) : (
          <>
            <section>
              <div className="mb-1 text-xs uppercase tracking-wide text-slate-400">Dein Zug</div>
              <div className="grid grid-cols-3 gap-2 text-sm">
                {(["walk", "rest", "sleep"] as Mode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => setMode(m)}
                    className={`rounded-lg py-2 ${mode === m ? "bg-emerald-600" : "bg-slate-800 hover:bg-slate-700"}`}
                  >
                    {m === "walk" ? "🚶 Laufen" : m === "rest" ? "🫥 Verstecken" : "😴 Schlafen"}
                  </button>
                ))}
              </div>
              {mode === "walk" && (
                <div className="mt-2 space-y-2 text-sm">
                  <p className="text-slate-400">Tippe auf die Karte, um Wegpunkte zu setzen.</p>
                  {plan && (
                    <p className="rounded bg-slate-800 p-2">
                      {plan.km.toFixed(1)} km · −{plan.energyCost.toFixed(0)} Energie ({BASE_ENERGY_PER_KM}×{factor}/km)
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button disabled={!waypoints.length || busy} onClick={snap} className="flex-1 rounded bg-slate-700 py-2 disabled:opacity-40">
                      {busy ? "…" : snapped ? "Auf Wegen ✓" : "Auf Wege legen"}
                    </button>
                    <button disabled={!waypoints.length} onClick={() => { setWaypoints([]); setSnapped(null); }} className="rounded bg-slate-700 px-3 py-2 disabled:opacity-40">
                      Zurücksetzen
                    </button>
                  </div>
                </div>
              )}
              {mode === "sleep" && (
                <p className="mt-2 text-sm text-slate-400">
                  Unterschlupf (blau) in 50 m = 8 h Schlaf. Sonst wird ein Schlafsack verbraucht (6 h, bei Regen/Kälte schlechter).
                </p>
              )}
            </section>

            <section>
              <div className="mb-1 text-xs uppercase tracking-wide text-slate-400">Showdown-Wahl (geheim)</div>
              <div className="grid grid-cols-3 gap-2 text-sm">
                {([["sprint", "🏃 Sprint"], ["hide", "🫣 Verstecken"], ["distract", "🎭 Ablenken"]] as [Choice, string][]).map(([c, l]) => (
                  <button key={c} onClick={() => setChoice(c)} className={`rounded-lg py-2 ${choice === c ? "bg-indigo-600" : "bg-slate-800 hover:bg-slate-700"}`}>{l}</button>
                ))}
              </div>
              <p className="mt-1 text-xs text-slate-500">Sprint schlägt Ablenken, Ablenken schlägt Verstecken, Verstecken schlägt Sprint.</p>
            </section>

            <button onClick={endRound} className="rounded-lg bg-emerald-500 py-3 font-semibold text-slate-950 hover:bg-emerald-400">
              Runde auswerten ▶
            </button>
          </>
        )}

        <label className="flex items-center gap-2 text-xs text-slate-400">
          <input type="checkbox" checked={debug} onChange={(e) => setDebug(e.target.checked)} />
          Sucher-Sicht (Debug): Sucher, Pings ({PING_RADIUS_M} m) zeigen
        </label>

        <section className="min-h-0 flex-1">
          <div className="mb-1 text-xs uppercase tracking-wide text-slate-400">Ereignisse</div>
          <ul className="space-y-1 text-sm">
            {log.length === 0 && <li className="text-slate-500">Noch nichts passiert.</li>}
            {log.map((e, i) => (
              <li key={i} className="rounded bg-slate-800/60 px-2 py-1">
                <span className="mr-1 text-xs text-slate-500">R{e.round}</span>{e.text}
              </li>
            ))}
          </ul>
        </section>

        <Legend />
      </aside>
    </main>
  );
}

function Stat({ label, value, bar }: { label: string; value: string; bar?: number }) {
  return (
    <div className="rounded-lg bg-slate-800 p-2">
      <div className="flex justify-between"><span className="text-slate-400">{label}</span><b>{value}</b></div>
      {bar !== undefined && (
        <div className="mt-1 h-1.5 rounded bg-slate-700">
          <div className="h-full rounded bg-emerald-500" style={{ width: `${Math.max(0, Math.min(100, bar))}%` }} />
        </div>
      )}
    </div>
  );
}

function Legend() {
  const items: [string, string][] = [
    ["#f59e0b", "Energieriegel"], ["#a855f7", "Schlafsack"], ["#3b82f6", "Unterschlupf"], ["#111827", "Kamera"],
  ];
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-400">
      {items.map(([c, l]) => (
        <span key={l} className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: c }} />{l}</span>
      ))}
    </div>
  );
}
