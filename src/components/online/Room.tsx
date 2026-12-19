"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import MapView from "@/components/MapView";
import { Button, Legend, Stat } from "@/components/ui";
import {
  BASE_ENERGY_PER_KM, FALLBACK_WEATHER, energyFactor, planMove, reserves, simplifyPath,
  type Choice, type LngLat, type Player, type Weather,
} from "@/engine";
import { getSupabase } from "@/lib/supabase";
import type { EventRow, GameRow, KnowledgeRow, MoveRow, PlayerRow, PoiRow } from "@/lib/types";

interface Data {
  game: GameRow;
  players: PlayerRow[];
  pois: PoiRow[];
  pickedUp: string[]; // nur für das Versteck-Team lesbar
  knowledge: KnowledgeRow[];
  events: EventRow[];
  move: MoveRow | null;
}

type Mode = "walk" | "rest" | "sleep";

const MAX_PATH_POINTS = 480; // submit_move erlaubt höchstens 500

/** Lädt den Spielstand. Wirft bei Netz-/Serverfehlern; null nur, wenn die Partie sicher nicht existiert. */
async function loadAll(gameId: string): Promise<Data | null> {
  const sb = getSupabase();
  const { data: game, error: ge } = await sb.from("games").select("*").eq("id", gameId).maybeSingle();
  if (ge) throw new Error(ge.message);
  if (!game) return null;
  const round = (game as GameRow).round;
  const [pl, po, pk, kn, ev, mv] = await Promise.all([
    sb.from("game_players").select("*").eq("game_id", gameId).order("created_at"),
    sb.from("pois").select("key,kind,lng,lat").eq("game_id", gameId),
    sb.from("poi_pickups").select("key").eq("game_id", gameId),
    sb.from("knowledge").select("hider_id,round,lng,lat,radius_m").eq("game_id", gameId),
    sb.from("events").select("id,round,kind,text,lng,lat,radius_m,visible_to").eq("game_id", gameId).order("id", { ascending: false }).limit(100),
    sb.from("moves").select("round,move,choice").eq("game_id", gameId).eq("round", round).maybeSingle(),
  ]);
  for (const r of [pl, po, pk, kn, ev, mv]) if (r.error) throw new Error(r.error.message);
  return {
    game: game as GameRow,
    players: (pl.data as PlayerRow[]) ?? [],
    pois: (po.data as PoiRow[]) ?? [],
    pickedUp: ((pk.data as { key: string }[]) ?? []).map((r) => r.key),
    knowledge: (kn.data as KnowledgeRow[]) ?? [],
    events: (ev.data as EventRow[]) ?? [],
    move: (mv.data as MoveRow | null) ?? null,
  };
}

function useCountdown(iso: string | null): string {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!iso || !now) return "";
  const s = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export default function Room({ gameId, user, onLeave }: { gameId: string; user: User; onLeave: () => void }) {
  const sb = getSupabase();
  const [data, setData] = useState<Data | null>(null);
  const [missing, setMissing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bots, setBots] = useState(2);
  const [mode, setMode] = useState<Mode>("walk");
  const [waypoints, setWaypoints] = useState<LngLat[]>([]);
  const [snapped, setSnapped] = useState<LngLat[] | null>(null);
  const [choice, setChoice] = useState<Choice>("sprint");
  const [sent, setSent] = useState(false);

  const [loadErr, setLoadErr] = useState<string | null>(null);
  const dataRef = useRef<Data | null>(null);
  const reqSeq = useRef(0);
  const appliedSeq = useRef(0);

  // Antworten laufen nicht in der Reihenfolge der Anfragen ein: veraltete oder frühere Runden verwerfen.
  const reload = useCallback(async () => {
    const id = ++reqSeq.current;
    try {
      const d = await loadAll(gameId);
      if (id < appliedSeq.current) return;
      appliedSeq.current = id;
      if (!d) { setMissing(true); return; }
      if (dataRef.current && d.game.round < dataRef.current.game.round) return;
      dataRef.current = d;
      setMissing(false);
      setLoadErr(null);
      setData(d);
    } catch (e) {
      // Ladefehler (Netz, 5xx, abgelaufene Sitzung): alte Anzeige behalten statt "nicht gefunden"/"ausgeschieden".
      setLoadErr(e instanceof Error ? e.message : "Laden fehlgeschlagen");
    }
  }, [gameId]);

  useEffect(() => {
    let off = false;
    const run = () => { if (!off) void reload(); };
    run();
    const ch = sb.channel(`game:${gameId}`);
    for (const table of ["games", "game_players", "events", "knowledge"]) {
      ch.on("postgres_changes", { event: "*", schema: "public", table, filter: table === "games" ? `id=eq.${gameId}` : `game_id=eq.${gameId}` }, run);
    }
    ch.subscribe();
    const poll = setInterval(run, 30000);
    return () => { off = true; clearInterval(poll); sb.removeChannel(ch); };
  }, [gameId, sb, reload]);

  const me = data?.players.find((p) => p.user_id === user.id) ?? null;
  const game = data?.game ?? null;
  const weather: Weather = game?.weather ?? FALLBACK_WEATHER;
  const countdown = useCountdown(game?.next_resolve_at ?? null);
  const isOwner = game?.owner_id === user.id;

  // Neue Runde: Plan und „gespeichert“-Anzeige zurücksetzen (State-Anpassung im Render, kein Effect).
  const [seenRound, setSeenRound] = useState<number | null>(null);
  if (game && seenRound !== game.round) {
    setSeenRound(game.round);
    setWaypoints([]);
    setSnapped(null);
    setSent(false);
  }

  const enginePlayer: Player | null = me && {
    id: me.id, name: me.name, team: me.team, pos: [me.lng, me.lat],
    energy: me.energy, sleepHours: me.sleep_hours, bars: me.bars, bags: me.bags, status: me.status,
  };

  const plan = useMemo(() => {
    const path = snapped ?? waypoints;
    if (!enginePlayer || mode !== "walk" || path.length === 0) return null;
    return planMove(enginePlayer, { type: "walk", path }, weather);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, snapped, waypoints, me?.lng, me?.lat, me?.energy, weather]);

  const onMapClick = useCallback((p: LngLat) => {
    if (game?.status !== "running" || me?.status !== "free" || mode !== "walk") return;
    setSnapped(null);
    setSent(false);
    setWaypoints((w) => [...w, p]);
  }, [game?.status, me?.status, mode]);

  if (missing) return <div className="p-8 text-center">Partie nicht gefunden. <button className="underline" onClick={onLeave}>Zurück</button></div>;
  if (!data || !game) {
    return (
      <div className="grid h-dvh place-items-center text-slate-400">
        <div className="text-center">
          <p>Lade Partie …</p>
          {loadErr && <p role="alert" className="mt-2 text-sm text-rose-300">{loadErr}</p>}
        </div>
      </div>
    );
  }

  const call = async (fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true);
    setErr(null);
    const { error } = await fn();
    if (error) setErr(error.message);
    setBusy(false);
    await reload();
  };

  const start = () => call(async () => {
    const { data: d, error } = await sb.functions.invoke("game-start", { body: { game_id: game.id, bots } });
    if (error) {
      let msg = error.message;
      try { msg = (await (error as { context?: Response }).context?.json())?.error ?? msg; } catch { /* ignore */ }
      return { error: { message: msg } };
    }
    return { error: (d as { error?: string })?.error ? { message: (d as { error: string }).error } : null };
  });

  const resolveNow = () => call(async () => {
    const { data: d, error } = await sb.functions.invoke("game-resolve", { body: { game_id: game.id } });
    if (error) {
      let msg = error.message;
      try { msg = (await (error as { context?: Response }).context?.json())?.error ?? msg; } catch { /* ignore */ }
      return { error: { message: msg } };
    }
    const r = (d as { resolved?: { ok: boolean; error?: string }[] })?.resolved?.[0];
    return { error: r && !r.ok ? { message: r.error ?? "Fehler" } : null };
  });

  const snap = async () => {
    if (!me || waypoints.length === 0) return;
    setBusy(true);
    try {
      const coords = [[me.lng, me.lat], ...waypoints].map((c) => c.join(",")).join(";");
      const r = await fetch(`https://routing.openstreetmap.de/routed-foot/route/v1/foot/${coords}?overview=full&geometries=geojson`);
      const line = (await r.json()).routes?.[0]?.geometry?.coordinates as LngLat[] | undefined;
      if (line?.length) setSnapped(line);
    } catch { /* Luftlinie bleibt */ }
    setBusy(false);
  };

  const submit = () => {
    // Die Datenbank nimmt höchstens 500 Punkte; die volle OSRM-Geometrie wird vereinfacht.
    const path = simplifyPath(snapped ?? waypoints, MAX_PATH_POINTS);
    const move = mode === "walk" && path.length ? { type: "walk", path } : mode === "sleep" ? { type: "sleep" } : { type: "rest" };
    return call(async () => {
      const { error } = await sb.rpc("submit_move", { p_game: game.id, p_move: move, p_choice: me?.team === "hider" ? choice : null });
      if (!error) setSent(true);
      return { error };
    });
  };

  const seekersView = me?.team === "seeker";
  const finished = game.status === "finished";
  const mapPlayers = data.players.map((p) => ({ pos: [p.lng, p.lat] as LngLat, team: p.team, status: p.status, mine: p.id === me?.id }));
  // Pings und Kamera-Sichtungen der letzten Auswertung (nur Sucher; nach Spielende alle)
  const mapPings = (seekersView || finished)
    ? [
        ...data.knowledge.map((k) => ({ pos: [k.lng, k.lat] as LngLat, radiusM: k.radius_m })),
        ...data.events
          .filter((e) => e.kind === "sighting" && e.round === game.round - 1 && e.lng != null && e.lat != null)
          .map((e) => ({ pos: [e.lng!, e.lat!] as LngLat, radiusM: e.radius_m ?? 100 })),
      ]
    : [];
  const picked = new Set(data.pickedUp);
  const mapPois = data.pois.filter((p) => !picked.has(p.key)).map((p) => ({ kind: p.kind, pos: [p.lng, p.lat] as LngLat }));
  const area = { center: [game.area_lng, game.area_lat] as LngLat, radiusM: game.area_radius_m };
  const factor = energyFactor(weather);
  const roundLabel = Math.min(game.round, game.max_rounds);

  const events = (
    <section className="min-h-0 flex-1">
      <div className="mb-1 text-xs uppercase tracking-wide text-slate-400">Ereignisse</div>
      <ul className="space-y-1 text-sm">
        {data.events.length === 0 && <li className="text-slate-500">Noch nichts passiert.</li>}
        {data.events.map((e) => (
          <li key={e.id} className="rounded bg-slate-800/60 px-2 py-1"><span className="mr-1 text-xs text-slate-500">R{e.round}</span>{e.text}</li>
        ))}
      </ul>
    </section>
  );

  return (
    <main className="flex h-dvh flex-col md:flex-row">
      {game.status === "lobby" ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-md space-y-4 rounded-xl bg-slate-900 p-6">
            <h1 className="text-2xl font-bold">Lobby</h1>
            <div className="rounded-lg bg-slate-800 p-4 text-center">
              <div className="text-sm text-slate-400">Beitrittscode</div>
              <div data-testid="code" className="font-mono text-4xl font-bold tracking-widest">{game.code}</div>
            </div>
            <ul className="space-y-1">
              {data.players.map((p) => (
                <li key={p.id} className="flex items-center justify-between rounded-lg bg-slate-800 px-3 py-2 text-sm">
                  <span>{p.name}{p.user_id === game.owner_id ? " 👑" : ""}{p.id === me?.id ? " (du)" : ""}</span>
                  <span className="text-slate-400">{p.team === "hider" ? "🫥 Versteckt" : "🔎 Sucher"}</span>
                </li>
              ))}
            </ul>
            <div className="grid grid-cols-2 gap-2">
              <Button disabled={busy || me?.team === "hider"} onClick={() => call(() => sb.rpc("set_team", { p_game: game.id, p_team: "hider" }))}>Zu den Versteckten</Button>
              <Button disabled={busy || me?.team === "seeker"} onClick={() => call(() => sb.rpc("set_team", { p_game: game.id, p_team: "seeker" }))}>Zu den Suchern</Button>
            </div>
            <p className="text-xs text-slate-500">
              {game.max_rounds} Runden · {(game.area_radius_m / 1000).toFixed(1)} km Radius ·{" "}
              {game.mode === "scheduled" ? "Auswertung 12:00 und 20:00 Uhr" : "manuelle Auswertung durch den Ersteller"}
            </p>
            {isOwner ? (
              <div className="space-y-2">
                <label className="flex flex-col gap-1 text-sm">Computer-Sucher (Bots): {bots}
                  <input type="range" min={0} max={6} value={bots} onChange={(e) => setBots(Number(e.target.value))} />
                </label>
                <Button tone="green" className="w-full" disabled={busy} onClick={start}>Partie starten</Button>
              </div>
            ) : <p className="text-center text-sm text-slate-400">Warte, bis der Ersteller startet …</p>}
            {err && <p role="alert" className="rounded bg-rose-900/50 p-2 text-sm text-rose-200">{err}</p>}
            <Button className="w-full" onClick={() => call(async () => { const r = await sb.rpc("leave_game", { p_game: game.id }); if (!r.error) onLeave(); return r; })}>
              {isOwner ? "Partie löschen" : "Verlassen"}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <MapView area={area} pois={mapPois} players={mapPlayers} route={plan && plan.path.length > 1 ? plan.path : null}
            waypoints={waypoints} pings={mapPings} onMapClick={onMapClick} />
          <aside className="flex w-full flex-col gap-3 overflow-y-auto border-t border-slate-800 bg-slate-900 p-4 md:w-96 md:border-l md:border-t-0">
            <header className="flex items-baseline justify-between">
              <button onClick={onLeave} className="text-sm text-slate-400 underline">← Übersicht</button>
              <span className="text-sm text-slate-400">Code {game.code} · Runde {roundLabel}/{game.max_rounds}</span>
            </header>

            <section className="rounded-lg bg-slate-800 p-3 text-sm">
              <div className="mb-1 flex justify-between font-medium">
                <span>Wetter {weather.source === "live" ? "(live)" : "(Ersatzwert)"}</span><span>×{factor} Energie/km</span>
              </div>
              <div className="text-slate-300">{weather.tempC.toFixed(1)} °C · {weather.precipMm.toFixed(1)} mm · Wind {weather.windKmh.toFixed(0)} km/h</div>
              {game.status === "running" && (
                <div className="mt-1 text-xs text-slate-400">
                  {game.next_resolve_at ? `Planungsschluss in ${countdown}` : "Manuell: der Ersteller wertet die Runde aus"}
                </div>
              )}
            </section>

            {me && (
              <section className="grid grid-cols-2 gap-2 text-sm">
                <div className="col-span-2 text-center text-slate-300">{me.name} · {me.team === "hider" ? "🫥 Versteckter" : "🔎 Sucher"}{me.status === "caught" ? " · gefangen" : ""}</div>
                <Stat label="Energie" value={`${Math.round(me.energy)} %`} bar={me.energy} />
                <Stat label="Schlaf" value={`${me.sleep_hours} h`} bar={(me.sleep_hours / 12) * 100} />
                <Stat label="Riegel" value={String(me.bars)} />
                <Stat label="Schlafsack" value={String(me.bags)} />
                {me.team === "hider" && (
                  <div className="col-span-2 rounded-lg bg-slate-800 p-2 text-center">
                    Fluchtreserve: <b className={reserves({ bars: me.bars, sleepHours: me.sleep_hours }) >= 3 ? "text-emerald-400" : "text-amber-400"}>{reserves({ bars: me.bars, sleepHours: me.sleep_hours })}</b> / 3 nötig
                  </div>
                )}
              </section>
            )}

            {finished ? (
              <div className="rounded-lg bg-indigo-600 p-3 text-center font-semibold">
                {game.winner === "hiders" ? "🎉 Die Versteckten haben überlebt!" : "🚨 Die Sucher haben alle gefangen."}
                <button onClick={onLeave} className="mt-2 block w-full rounded bg-white/20 py-2">Zur Übersicht</button>
              </div>
            ) : me?.status === "free" ? (
              <>
                <section>
                  <div className="mb-1 text-xs uppercase tracking-wide text-slate-400">Dein Zug (geheim)</div>
                  <div className="grid grid-cols-3 gap-2 text-sm">
                    {(["walk", "rest", "sleep"] as Mode[]).map((m) => (
                      <button key={m} onClick={() => { setMode(m); setSent(false); }} className={`rounded-lg py-2 ${mode === m ? "bg-emerald-600" : "bg-slate-800 hover:bg-slate-700"}`}>
                        {m === "walk" ? "🚶 Laufen" : m === "rest" ? "🫥 Verstecken" : "😴 Schlafen"}
                      </button>
                    ))}
                  </div>
                  {mode === "walk" && (
                    <div className="mt-2 space-y-2 text-sm">
                      <p className="text-slate-400">Tippe auf die Karte, um Wegpunkte zu setzen.</p>
                      {plan && <p className="rounded bg-slate-800 p-2">{plan.km.toFixed(1)} km · −{plan.energyCost.toFixed(0)} Energie ({BASE_ENERGY_PER_KM}×{factor}/km)</p>}
                      <div className="flex gap-2">
                        <Button className="flex-1" disabled={!waypoints.length || busy} onClick={snap}>{snapped ? "Auf Wegen ✓" : "Auf Wege legen"}</Button>
                        <Button disabled={!waypoints.length} onClick={() => { setWaypoints([]); setSnapped(null); setSent(false); }}>Zurücksetzen</Button>
                      </div>
                    </div>
                  )}
                </section>
                {me.team === "hider" && (
                  <section>
                    <div className="mb-1 text-xs uppercase tracking-wide text-slate-400">Showdown-Wahl (geheim)</div>
                    <div className="grid grid-cols-3 gap-2 text-sm">
                      {([["sprint", "🏃 Sprint"], ["hide", "🫣 Verstecken"], ["distract", "🎭 Ablenken"]] as [Choice, string][]).map(([c, l]) => (
                        <button key={c} onClick={() => { setChoice(c); setSent(false); }} className={`rounded-lg py-2 ${choice === c ? "bg-indigo-600" : "bg-slate-800 hover:bg-slate-700"}`}>{l}</button>
                      ))}
                    </div>
                  </section>
                )}
                <Button tone="green" className="py-3" disabled={busy || (mode === "walk" && !waypoints.length)} onClick={submit}>
                  {sent || data.move ? "Zug aktualisieren ✓" : "Zug abgeben"}
                </Button>
                {(sent || data.move) && <p className="text-center text-xs text-emerald-400">Dein Zug für Runde {game.round} ist gespeichert. Du kannst ihn bis zum Planungsschluss ändern.</p>}
              </>
            ) : <p className="rounded-lg bg-slate-800 p-3 text-center text-sm text-slate-300">Du bist ausgeschieden und schaust zu.</p>}

            {isOwner && game.mode === "manual" && game.status === "running" && (
              <Button tone="red" disabled={busy} onClick={resolveNow}>Runde jetzt auswerten (Ersteller)</Button>
            )}
            {(err || loadErr) && <p role="alert" className="rounded bg-rose-900/50 p-2 text-sm text-rose-200">{err ?? `Verbindungsproblem: ${loadErr}`}</p>}
            {events}
            <Legend />
          </aside>
        </>
      )}
    </main>
  );
}
