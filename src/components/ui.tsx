export function Stat({ label, value, bar }: { label: string; value: string; bar?: number }) {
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

export function Legend() {
  const items: [string, string][] = [
    ["#f59e0b", "Energieriegel"], ["#a855f7", "Schlafsack"], ["#3b82f6", "Unterschlupf"], ["#111827", "Kamera"],
  ];
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-400">
      {items.map(([c, l]) => (
        <span key={l} className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-full ring-1 ring-white/70" style={{ background: c }} />{l}</span>
      ))}
    </div>
  );
}

export function Button({
  children, onClick, disabled, tone = "slate", className = "", type = "button",
}: {
  children: React.ReactNode; onClick?: () => void; disabled?: boolean;
  tone?: "slate" | "green" | "indigo" | "red"; className?: string; type?: "button" | "submit";
}) {
  const tones = {
    slate: "bg-slate-800 hover:bg-slate-700",
    green: "bg-emerald-500 text-slate-950 hover:bg-emerald-400 font-semibold",
    indigo: "bg-indigo-600 hover:bg-indigo-500",
    red: "bg-rose-700 hover:bg-rose-600",
  };
  return (
    <button type={type} onClick={onClick} disabled={disabled}
      className={`rounded-lg px-3 py-2 text-sm disabled:opacity-40 ${tones[tone]} ${className}`}>
      {children}
    </button>
  );
}
