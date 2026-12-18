/** Auswertungszeiten: 12:00 und 20:00 Uhr, Zeitzone Europe/Berlin. */
export const ROUND_HOURS = [12, 20] as const;
export const TIME_ZONE = "Europe/Berlin";

const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});

function berlinHourMinute(d: Date): [number, number] {
  const parts = fmt.formatToParts(d);
  const h = Number(parts.find((p) => p.type === "hour")?.value);
  const m = Number(parts.find((p) => p.type === "minute")?.value);
  return [h, m];
}

/** Nächster Auswertungszeitpunkt strikt nach `from`. */
export function nextRoundTime(from: Date): Date {
  const start = new Date(Math.floor(from.getTime() / 60000) * 60000 + 60000);
  for (let i = 0; i < 25 * 60; i++) {
    const t = new Date(start.getTime() + i * 60000);
    const [h, m] = berlinHourMinute(t);
    if (m === 0 && (ROUND_HOURS as readonly number[]).includes(h)) return t;
  }
  throw new Error("no round time found");
}
