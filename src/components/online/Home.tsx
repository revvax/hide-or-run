"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { getSupabase } from "@/lib/supabase";
import type { GameRow } from "@/lib/types";
import { Button } from "@/components/ui";

const STATUS: Record<GameRow["status"], string> = { lobby: "Lobby", running: "läuft", finished: "beendet" };

export default function Home({ user, onOpen }: { user: User; onOpen: (id: string) => void }) {
  const sb = getSupabase();
  const [name, setName] = useState("");
  const [team, setTeam] = useState<"hider" | "seeker">("hider");
  const [mode, setMode] = useState<"scheduled" | "manual">("manual");
  const [rounds, setRounds] = useState(14);
  const [radius, setRadius] = useState(3500);
  const [code, setCode] = useState("");
  const [games, setGames] = useState<GameRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem("hor-name");
    if (saved) setName(saved); // eslint-disable-line react-hooks/set-state-in-effect
  }, []);

  const refresh = useCallback(async () => {
    const { data } = await sb.from("games").select("*").order("created_at", { ascending: false }).limit(20);
    setGames((data as GameRow[]) ?? []);
  }, [sb]);

  useEffect(() => {
    let off = false;
    sb.from("games").select("*").order("created_at", { ascending: false }).limit(20)
      .then(({ data }) => { if (!off) setGames((data as GameRow[]) ?? []); });
    return () => { off = true; };
  }, [sb]);

  const run = async (fn: () => Promise<string | null>) => {
    if (!name.trim()) { setErr("Bitte zuerst einen Spielernamen eingeben."); return; }
    localStorage.setItem("hor-name", name.trim());
    setBusy(true);
    setErr(null);
    const id = await fn();
    setBusy(false);
    if (id) onOpen(id);
  };

  const create = () => run(async () => {
    const { data, error } = await sb.rpc("create_game", {
      p_name: name.trim(), p_team: team, p_mode: mode, p_max_rounds: rounds, p_radius: radius,
    });
    if (error) { setErr(error.message); return null; }
    return (data as { id: string }).id;
  });

  const join = () => run(async () => {
    const { data, error } = await sb.rpc("join_game", { p_code: code, p_name: name.trim(), p_team: "seeker" });
    if (error) { setErr(error.message); return null; }
    return data as string;
  });

  const input = "rounded-lg bg-slate-800 px-3 py-2 outline-none ring-emerald-500 focus:ring-2";
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Hide or Run online</h1>
        <div className="flex items-center gap-3 text-sm text-slate-400">
          <span>{user.email ?? "Gast"}</span>
          <Button onClick={() => sb.auth.signOut()}>Abmelden</Button>
        </div>
      </header>

      <label className="flex flex-col gap-1 text-sm">Spielername
        <input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} className={input} placeholder="z. B. Hanna" />
      </label>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="flex flex-col gap-3 rounded-xl bg-slate-900 p-4">
          <h2 className="font-semibold">Neue Partie</h2>
          <div className="grid grid-cols-2 gap-2">
            {(["hider", "seeker"] as const).map((t) => (
              <button key={t} onClick={() => setTeam(t)} className={`rounded-lg py-2 text-sm ${team === t ? "bg-emerald-600" : "bg-slate-800"}`}>
                {t === "hider" ? "🫥 Ich verstecke mich" : "🔎 Ich suche"}
              </button>
            ))}
          </div>
          <label className="flex flex-col gap-1 text-sm">Auswertung
            <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className={input}>
              <option value="manual">Manuell (Ersteller löst aus – zum Testen)</option>
              <option value="scheduled">Automatisch um 12:00 und 20:00 Uhr</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">Runden: {rounds}
            <input type="range" min={1} max={30} value={rounds} onChange={(e) => setRounds(Number(e.target.value))} />
          </label>
          <label className="flex flex-col gap-1 text-sm">Spielgebiet Hamburg: Radius {(radius / 1000).toFixed(1)} km
            <input type="range" min={1000} max={10000} step={500} value={radius} onChange={(e) => setRadius(Number(e.target.value))} />
          </label>
          <Button tone="green" onClick={create} disabled={busy}>Partie erstellen</Button>
        </section>

        <section className="flex flex-col gap-3 rounded-xl bg-slate-900 p-4">
          <h2 className="font-semibold">Mit Code beitreten</h2>
          <input value={code} maxLength={6} onChange={(e) => setCode(e.target.value.toUpperCase())} className={`${input} text-center font-mono text-xl tracking-widest`} placeholder="ABC123" />
          <Button tone="indigo" onClick={join} disabled={busy || code.length < 6}>Als Sucher beitreten</Button>
          <p className="text-xs text-slate-500">Das Team kannst du in der Lobby noch wechseln.</p>
        </section>
      </div>

      {err && <p role="alert" className="rounded bg-rose-900/50 p-2 text-sm text-rose-200">{err}</p>}

      <section className="rounded-xl bg-slate-900 p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">Meine Partien</h2>
          <button onClick={refresh} className="text-sm text-slate-400 underline">Aktualisieren</button>
        </div>
        {games.length === 0 && <p className="text-sm text-slate-500">Noch keine Partien.</p>}
        <ul className="space-y-1">
          {games.map((g) => (
            <li key={g.id}>
              <button onClick={() => onOpen(g.id)} className="flex w-full items-center justify-between rounded-lg bg-slate-800 px-3 py-2 text-left text-sm hover:bg-slate-700">
                <span className="font-mono">{g.code}</span>
                <span className="text-slate-400">{STATUS[g.status]}{g.status === "running" ? ` · Runde ${g.round}/${g.max_rounds}` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <Link href="/" className="text-center text-sm text-slate-500 underline">Solo gegen KI-Sucher spielen</Link>
    </div>
  );
}
