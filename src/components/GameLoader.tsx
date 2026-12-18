"use client";

import dynamic from "next/dynamic";

const Game = dynamic(() => import("./Game"), {
  ssr: false,
  loading: () => <div className="grid h-dvh place-items-center text-slate-400">Lade Hamburg …</div>,
});

export default function GameLoader() {
  return <Game />;
}
