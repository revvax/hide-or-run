import {
  nextRoundTime,
  resolveRound,
  seekerMoves,
  type Choice,
  type GameState,
  type Knowledge,
  type LngLat,
  type Move,
  type Weather,
} from "../../../src/engine/index";
import {
  adminClient,
  corsHeaders,
  fetchWeather,
  isUuid,
  json,
  secureRng,
  userFromRequest,
  type Admin,
} from "../_lib/server";

/** Pfade aus der Datenbank defensiv prüfen, bevor die Engine sie sieht. */
function cleanMove(raw: unknown): Move | undefined {
  const m = raw as { type?: string; path?: unknown };
  if (m?.type === "rest" || m?.type === "sleep") return { type: m.type };
  if (m?.type === "walk" && Array.isArray(m.path) && m.path.length >= 1 && m.path.length <= 500) {
    const path: LngLat[] = [];
    for (const p of m.path) {
      if (!Array.isArray(p) || p.length !== 2) return undefined;
      const [lng, lat] = p as number[];
      if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) return undefined;
      path.push([lng, lat]);
    }
    return { type: "walk", path };
  }
  return undefined;
}

async function resolveGame(admin: Admin, gameId: string) {
  // Gehen während der Auswertung noch Züge ein, verwirft apply_round ("Züge geändert"): neu lesen.
  for (let attempt = 0; ; attempt++) {
    try {
      return await resolveOnce(admin, gameId);
    } catch (e) {
      if (attempt < 2 && e instanceof Error && e.message.includes("Züge geändert")) continue;
      throw e;
    }
  }
}

async function resolveOnce(admin: Admin, gameId: string) {
  const { data: g } = await admin.from("games").select("*").eq("id", gameId).maybeSingle();
  if (!g) throw new Error("Partie nicht gefunden");
  if (g.status !== "running") throw new Error("Partie läuft nicht");

  // Wetter vor den Zügen holen: zwischen Lesen der Züge und apply_round soll wenig Zeit liegen.
  const weather: Weather = await fetchWeather([g.area_lng, g.area_lat], g.weather as Weather | null);

  const [pl, po, kn, mv, pk] = await Promise.all([
    admin.from("game_players").select("*").eq("game_id", g.id),
    admin.from("pois").select("*").eq("game_id", g.id),
    admin.from("knowledge").select("*").eq("game_id", g.id),
    admin.from("moves").select("*").eq("game_id", g.id).eq("round", g.round),
    admin.from("poi_pickups").select("key").eq("game_id", g.id),
  ]);
  const pickedUp = new Set((pk.data ?? []).map((r) => r.key as string));
  for (const r of [pl, po, kn, mv, pk]) if (r.error) throw new Error(r.error.message);

  const knowledge: Record<string, Knowledge> = {};
  for (const k of kn.data!) knowledge[k.hider_id] = { pos: [k.lng, k.lat], radiusM: k.radius_m, round: k.round };

  const state: GameState = {
    round: g.round,
    maxRounds: g.max_rounds,
    area: { center: [g.area_lng, g.area_lat], radiusM: g.area_radius_m },
    players: pl.data!.map((p) => ({
      id: p.id, name: p.name, team: p.team, pos: [p.lng, p.lat] as LngLat,
      energy: p.energy, sleepHours: p.sleep_hours, bars: p.bars, bags: p.bags, status: p.status,
    })),
    pois: po.data!.map((p) => ({ id: p.key, kind: p.kind, pos: [p.lng, p.lat] as LngLat, taken: pickedUp.has(p.key) })),
    knowledge,
    winner: null,
  };

  const rng = secureRng();
  const moves: Record<string, Move> = {};
  const hiderChoice: Record<string, Choice> = {};
  for (const m of mv.data!) {
    const clean = cleanMove(m.move);
    if (clean) moves[m.player_id] = clean;
    if (m.choice) hiderChoice[m.player_id] = m.choice as Choice;
  }
  // Bots ziehen auf den letzten Hinweis zu; Menschen ohne Zug bleiben stehen und verstecken sich.
  const aiMoves = seekerMoves(state, rng);
  for (const p of pl.data!) if (p.is_bot && p.status === "free" && aiMoves[p.id]) moves[p.id] = aiMoves[p.id];

  const { state: next, events } = resolveRound(state, moves, weather, rng, { hiderChoice });

  let stamp: string | null = null;
  for (const m of mv.data!) if (stamp === null || m.updated_at > stamp) stamp = m.updated_at;
  const takenBefore = new Set(state.pois.filter((p) => p.taken).map((p) => p.id));
  const payload = {
    players: next.players.map((p) => ({
      id: p.id, lng: p.pos[0], lat: p.pos[1], energy: p.energy,
      sleep_hours: p.sleepHours, bars: p.bars, bags: p.bags, status: p.status,
    })),
    pois_taken: next.pois.filter((p) => p.taken && !takenBefore.has(p.id)).map((p) => p.id),
    knowledge: Object.entries(next.knowledge).map(([hider_id, k]) => ({
      hider_id, round: k.round, lng: k.pos[0], lat: k.pos[1], radius_m: k.radiusM,
    })),
    events: events.map((e) => ({
      round: e.round, kind: e.kind, text: e.text,
      lng: e.pos?.[0] ?? null, lat: e.pos?.[1] ?? null, radius_m: e.radiusM ?? null,
      visible_to: e.visibleTo ?? "all",
    })),
    moves: { count: mv.data!.length, stamp },
    round: next.round,
    winner: next.winner,
    weather,
    next_resolve_at: g.mode === "scheduled" ? nextRoundTime(new Date()).toISOString() : null,
  };
  const { error } = await admin.rpc("apply_round", { p_game: g.id, p_expected_round: g.round, p_payload: payload });
  if (error) throw new Error(error.message);
  return { game_id: g.id, round: g.round, winner: next.winner };
}

// Auswertung: per Cron (Header x-cron-secret) für alle fälligen Partien,
// oder durch den Ersteller einer Partie im manuellen Modus.
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST erwartet" }, 405);
  try {
    const admin = adminClient();
    const body = await req.json().catch(() => ({}));
    const secret = req.headers.get("x-cron-secret");
    let ids: string[] = [];

    if (secret) {
      const { data } = await admin.rpc("cron_secret_matches", { p_secret: secret });
      if (data !== true) return json({ error: "Nicht erlaubt" }, 401);
      const { data: due, error } = await admin
        .from("games").select("id").eq("status", "running").eq("mode", "scheduled")
        .lte("next_resolve_at", new Date().toISOString()).limit(50);
      if (error) return json({ error: error.message }, 500);
      ids = (due ?? []).map((d) => d.id);
    } else {
      const user = await userFromRequest(admin, req);
      if (!user) return json({ error: "Nicht angemeldet" }, 401);
      if (!isUuid(body.game_id)) return json({ error: "game_id fehlt" }, 400);
      const { data: g } = await admin.from("games").select("owner_id, mode, status").eq("id", body.game_id).maybeSingle();
      if (!g) return json({ error: "Partie nicht gefunden" }, 404);
      if (g.owner_id !== user.id) return json({ error: "Nur der Ersteller" }, 403);
      if (g.mode !== "manual") return json({ error: "Nur im manuellen Modus (sonst 12:00/20:00 Uhr)" }, 403);
      if (g.status !== "running") return json({ error: "Partie läuft nicht" }, 409);
      ids = [body.game_id];
    }

    const results = [];
    for (const id of ids) {
      try {
        results.push({ ok: true, ...(await resolveGame(admin, id)) });
      } catch (e) {
        results.push({ ok: false, game_id: id, error: e instanceof Error ? e.message : "Fehler" });
      }
    }
    return json({ resolved: results });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Fehler" }, 500);
  }
});
