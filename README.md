# Hide or Run

Rundenbasiertes Versteckspiel auf der echten Stadtkarte (Start: **Hamburg**), inspiriert von Manhunt.
Versteck-Team gegen Such-Team. Jede Runde plant jeder geheim seinen Zug, das **Live-Wetter** (Open-Meteo)
bestimmt, wie viel Energie das Laufen kostet. Regelwerk: [`docs/rules.md`](docs/rules.md).

## Spielmodi
- **Solo** (`/`): du als Versteckter gegen Computer-Sucher, Auswertung per Knopf.
- **Online** (`/online`): Mehrspieler mit Konto, Lobby (Beitrittscode), Realtime und echter Auswertung
  um **12:00 und 20:00 Uhr (Europe/Berlin)** – oder manuell durch den Ersteller (zum Testen).

## Entwickeln
```bash
cp .env.example .env.local   # Supabase-URL + Publishable Key
npm install
npm run dev                  # http://localhost:3000
npm test                     # Engine-Tests (Vitest)
```

## Architektur
| Teil | Wo | Aufgabe |
|---|---|---|
| Engine | `src/engine` | reine TypeScript-Spiellogik (Regeln, Wetter, Fang, Showdown, KI), voll getestet |
| Client | `src/components`, `src/app` | Next.js + MapLibre, Supabase JS (Auth, RPC, Realtime) |
| Datenbank | `supabase/migrations` | Tabellen + Row Level Security (Nebel des Krieges) + RPCs |
| Server-Logik | `supabase/functions` | Edge Functions `game-start`, `game-resolve` (Engine als Bündel) |
| Zeitplan | `pg_cron` + `pg_net` | ruft `game-resolve` zu den Rundenzeiten auf; Secret liegt im Vault |

**Sicherheitsmodell:** Clients lesen nur, was ihr Team sehen darf (RLS), und schreiben ausschließlich über
`create_game`, `join_game`, `set_team`, `leave_game`, `submit_move`. Zustandsänderungen am Spiel
(`apply_start`, `apply_round`) sind nur für die Edge Functions (service role) erreichbar.

### Edge Functions bauen und deployen
```bash
node scripts/build-edge.mjs   # bündelt Engine + Function nach dist/edge/<name>/index.ts
```
Die gebündelte Datei `dist/edge/<name>/index.ts` wird als Function deployt (`game-resolve` mit
`verify_jwt=false`, da sie per Cron-Secret bzw. Nutzer-JWT selbst authentifiziert).

## Einrichtung in Supabase (einmalig, im Dashboard)
- **Authentication → Providers → Email:** „Confirm email“ ausschalten (zum schnellen Testen) oder SMTP einrichten.
- **Authentication → Sign In / Providers:** „Allow anonymous sign-ins“ aktivieren, damit „Als Gast spielen“ geht.
- Optional: „Leaked password protection“ aktivieren (Pro-Plan).
