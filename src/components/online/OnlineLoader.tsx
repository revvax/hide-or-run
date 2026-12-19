"use client";

import dynamic from "next/dynamic";

const OnlineApp = dynamic(() => import("./OnlineApp"), {
  ssr: false,
  loading: () => <div className="grid h-dvh place-items-center text-slate-400">Lade …</div>,
});

export default function OnlineLoader() {
  return <OnlineApp />;
}
