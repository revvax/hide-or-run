"use client";

import Link from "next/link";
import { useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { Button } from "@/components/ui";

export default function AuthPanel() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const sb = getSupabase();
    if (mode === "in") {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) setMsg({ ok: false, text: error.message === "Email not confirmed" ? "E-Mail noch nicht bestätigt – bitte den Link in der Bestätigungs-Mail öffnen." : error.message });
    } else {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) setMsg({ ok: false, text: error.message });
      else if (!data.session) setMsg({ ok: true, text: "Fast geschafft: Wir haben dir eine Bestätigungs-Mail geschickt. Danach kannst du dich anmelden." });
    }
    setBusy(false);
  };

  const guest = async () => {
    setBusy(true);
    setMsg(null);
    const { error } = await getSupabase().auth.signInAnonymously();
    if (error) setMsg({ ok: false, text: error.message.includes("nonymous") ? "Gast-Zugang ist in diesem Projekt noch nicht aktiviert. Bitte mit E-Mail anmelden." : error.message });
    setBusy(false);
  };

  return (
    <form onSubmit={submit} className="mx-auto mt-16 flex w-full max-w-sm flex-col gap-3 rounded-xl bg-slate-900 p-6">
      <h1 className="text-2xl font-bold">Hide or Run online</h1>
      <p className="text-sm text-slate-400">Melde dich an, um mit Freunden zu spielen.</p>
      <input
        type="email" required autoComplete="email" placeholder="E-Mail" value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="rounded-lg bg-slate-800 px-3 py-2 outline-none ring-emerald-500 focus:ring-2"
      />
      <input
        type="password" required minLength={8} autoComplete={mode === "in" ? "current-password" : "new-password"}
        placeholder="Passwort (mind. 8 Zeichen)" value={password} onChange={(e) => setPassword(e.target.value)}
        className="rounded-lg bg-slate-800 px-3 py-2 outline-none ring-emerald-500 focus:ring-2"
      />
      <Button type="submit" tone="green" disabled={busy}>{mode === "in" ? "Anmelden" : "Konto erstellen"}</Button>
      <button type="button" onClick={() => { setMode(mode === "in" ? "up" : "in"); setMsg(null); }} className="text-sm text-slate-400 underline">
        {mode === "in" ? "Noch kein Konto? Registrieren" : "Schon ein Konto? Anmelden"}
      </button>
      <Button onClick={guest} disabled={busy}>Als Gast spielen</Button>
      {msg && <p role="status" className={`rounded p-2 text-sm ${msg.ok ? "bg-emerald-900/50 text-emerald-200" : "bg-rose-900/50 text-rose-200"}`}>{msg.text}</p>}
      <Link href="/" className="text-center text-sm text-slate-500 underline">Zurück zum Solo-Spiel</Link>
    </form>
  );
}
