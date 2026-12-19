"use client";

import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { getSupabase, supabaseConfigured } from "@/lib/supabase";
import AuthPanel from "./AuthPanel";
import Home from "./Home";
import Room from "./Room";

export default function OnlineApp() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [gameId, setGameId] = useState<string | null>(null);

  useEffect(() => {
    if (!supabaseConfigured) return;
    const sb = getSupabase();
    sb.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null));
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => setUser(s?.user ?? null));
    const saved = new URLSearchParams(window.location.search).get("g");
    if (saved) setTimeout(() => setGameId(saved), 0);
    return () => sub.subscription.unsubscribe();
  }, []);

  const open = (id: string | null) => {
    setGameId(id);
    window.history.replaceState(null, "", id ? `?g=${id}` : window.location.pathname);
  };

  if (!supabaseConfigured) {
    return <div className="p-8 text-center text-slate-300">Supabase ist nicht konfiguriert. Setze NEXT_PUBLIC_SUPABASE_URL und NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (siehe .env.example).</div>;
  }
  if (user === undefined) return <div className="grid h-dvh place-items-center text-slate-400">Lade …</div>;
  if (!user) return <AuthPanel />;
  if (gameId) return <Room gameId={gameId} user={user} onLeave={() => open(null)} />;
  return <Home user={user} onOpen={open} />;
}
