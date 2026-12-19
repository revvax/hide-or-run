import {
  nextRoundTime,
  spawnPlayer,
  spawnPois,
  type LngLat,
} from "../../../src/engine/index";
import { adminClient, corsHeaders, fetchWeather, isUuid, json, secureRng, userFromRequest } from "../_lib/server";

// Startet eine Partie (nur der Ersteller): Positionen, Ressourcen-Orte, Bots, erstes Wetter.
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST erwartet" }, 405);
  try {
    const admin = adminClient();
    const user = await userFromRequest(admin, req);
    if (!user) return json({ error: "Nicht angemeldet" }, 401);

    const body = await req.json().catch(() => ({}));
    if (!isUuid(body.game_id)) return json({ error: "game_id fehlt" }, 400);
    const bots = Number.isInteger(body.bots) ? body.bots : 0;
    if (bots < 0 || bots > 12) return json({ error: "bots: 0 bis 12" }, 400);

    const { data: g } = await admin.from("games").select("*").eq("id", body.game_id).maybeSingle();
    if (!g) return json({ error: "Partie nicht gefunden" }, 404);
    if (g.owner_id !== user.id) return json({ error: "Nur der Ersteller kann starten" }, 403);
    if (g.status !== "lobby") return json({ error: "Partie läuft schon" }, 409);

    const area = { center: [g.area_lng, g.area_lat] as LngLat, radiusM: g.area_radius_m };
    // Wetter zuerst holen, damit zwischen Lesen der Lobby und apply_start nur wenig Zeit liegt.
    const weather = await fetchWeather(area.center);

    // apply_start bricht ab, falls sich die Lobby (Beitritt, Teamwechsel) inzwischen geändert hat.
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: players, error: pe } = await admin.from("game_players").select("*").eq("game_id", g.id);
      if (pe || !players) return json({ error: "Spieler nicht lesbar" }, 500);

      const rng = secureRng();
      const hiders = players.filter((p) => p.team === "hider");
      const humanSeekers = players.filter((p) => p.team === "seeker");
      if (hiders.length < 1) return json({ error: "Es braucht mindestens 1 Versteckten" }, 400);
      if (humanSeekers.length + bots < 1) return json({ error: "Es braucht mindestens 1 Sucher (oder Bots)" }, 400);

      const hiderSpawns = hiders.map((p) => ({ id: p.id, team: p.team, s: spawnPlayer("hider", area, rng) }));
      const avoid = hiderSpawns.map((h) => h.s.pos);
      const seekerSpawns = humanSeekers.map((p) => ({ id: p.id, team: p.team, s: spawnPlayer("seeker", area, rng, avoid) }));
      const botRows = Array.from({ length: bots }, (_, i) => {
        const s = spawnPlayer("seeker", area, rng, avoid);
        return { name: `Bot ${i + 1}`, lng: s.pos[0], lat: s.pos[1], energy: s.energy, sleep_hours: s.sleepHours, bars: s.bars, bags: s.bags };
      });
      const toRow = (x: { id: string; team: string; s: ReturnType<typeof spawnPlayer> }) => ({
        id: x.id, team: x.team, lng: x.s.pos[0], lat: x.s.pos[1], energy: x.s.energy,
        sleep_hours: x.s.sleepHours, bars: x.s.bars, bags: x.s.bags,
      });
      const pois = spawnPois(area, rng).map((p) => ({ key: p.id, kind: p.kind, lng: p.pos[0], lat: p.pos[1] }));

      const { error } = await admin.rpc("apply_start", {
        p_game: g.id,
        p_payload: {
          players: [...hiderSpawns, ...seekerSpawns].map(toRow),
          bots: botRows,
          pois,
          weather,
          next_resolve_at: g.mode === "scheduled" ? nextRoundTime(new Date()).toISOString() : null,
        },
      });
      if (!error) return json({ ok: true });
      if (!error.message.includes("Lobby hat sich geändert") || attempt === 2) return json({ error: error.message }, 400);
    }
    return json({ error: "Lobby hat sich laufend geändert" }, 409);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Fehler" }, 500);
  }
});
