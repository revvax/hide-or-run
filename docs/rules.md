# Hide or Run – Regelwerk (verbindlich)

Rundenbasiertes Versteckspiel auf einer echten Stadtkarte (erste Stadt: **Hamburg**), inspiriert von Manhunt.

## Zeit
- Zwei Entscheidungen pro Tag: Planungsschluss und Auswertung um **12:00 und 20:00 Uhr (Europe/Berlin)**.
- Spielerzahl: Mehrspieler online; maximal 2–3 Versteckte, beliebig viele Sucher.
- Rundenzahl und Spielgebiet stellt der Ersteller der Partie frei ein. Standard: 14 Runden (7 Tage), Innenstadt.
- Wer bis zur Auswertung keinen Zug abgibt, bleibt stehen und versteckt sich (wie die Aktion „Verstecken“).

## Sieg
- **Versteckte** gewinnen, wenn sie bis zur letzten Runde frei bleiben.
- **Sucher** gewinnen, wenn alle Versteckten gefangen sind. Gefangene scheiden aus und schauen zu.

## Ressourcen
| Ressource | Start (Versteckte, „knapp“) | Regel |
|---|---|---|
| Energie | 70 % | Laufen kostet 5 Energie/km × Wetterfaktor. Mindestens 500 m pro Zug sind immer möglich (bei 0 Energie kostenlos). Verstecken +10, Schlafen +40. |
| Schlaf | 4 h | Max. 12 h. Laufen kostet 1 h pro Zug. 4 h = 1 Schlaf-Einheit. |
| Energieriegel | 0 | Zählt als Ressource für die Flucht. Wird unterwegs aufgesammelt. |
| Schlafsack | 0 | Erlaubt Schlafen überall: +6 h. Bei Regen oder unter 5 °C nur +20 statt +40 Energie. |

Unterschlüpfe (Schlafplatz): Schlafen im Umkreis von 50 m gibt +8 h Schlaf und +40 Energie, ohne Verbrauch.
Riegel, Schlafsäcke, Unterschlüpfe und Kameras werden pro Partie **zufällig** verteilt. Aufsammeln: die Route läuft näher als 50 m vorbei.

## Live-Wetter (Open-Meteo), wirkt auf beide Teams
Faktor auf Energie/km: Regen (≥ 0,5 mm) +30 %, unter 0 °C +40 %, unter 5 °C +15 %, über 30 °C +30 %, Wind über 40 km/h +20 %.

## Hinweise für die Sucher
- **Ping jede Runde:** Kreis mit 1000 m Radius, in dem der Versteckte sicher liegt.
- **Kameras:** Läuft eine Route näher als 100 m an einer Kamera vorbei, erfahren die Sucher die Stelle, an der die Route der Kamera am nächsten kam (Kreis mit 100 m Radius, eine Runde lang auf der Karte). Der Ping der Runde bleibt zusätzlich bestehen.
- **Spuren:** Schlafen im Schlafsack und Funde sind für das Such-Team auswertbar (Ausbau).

## Begegnung und Fang
Begegnung = zwei Strecken kommen sich im selben Zeitfenster auf **≤ 50 m** nahe (Gehen mit 5 km/h). Geprüft wird der kleinste Abstand zwischen 10-Sekunden-Messpunkten, damit ein Gegenverkehr-Treffer nicht zwischen zwei Messungen durchrutscht.

**Reihenfolge auf der Zeitachse:** Es zählt, was der Versteckte bis zum Kontakt besitzt. Riegel und Schlafsäcke hinter dem Treffpunkt helfen nicht bei der Flucht. Wer gefangen wird, sammelt danach nichts mehr ein. Wer entkommt, läuft den Rest der Route weiter (und sammelt dort ein). Die Kosten des Laufens (Energie, 1 h Schlaf) werden nach der Begegnung abgezogen, ein Zug ohne Strecke kostet keinen Schlaf.

**Geheimer Zufall:** Startpositionen, Pings und Showdown-Würfe zieht der Server aus kryptografischem Zufall und speichert keinen Seed. Welche Ressourcen ein Versteckter eingesammelt hat, sehen nur Versteckte (Sucher sehen sonst am Zustand der Karte, wo jemand gelaufen ist).

| Sucher | Ergebnis |
|---|---|
| 1 | Flucht, wenn Reserve ≥ 3 (Riegel + 4-h-Schlaf-Einheiten). Die Flucht kostet 3. Sonst gefangen. |
| 2 | Alle Ressourcen verfallen → Showdown, 1 Sieg nötig. |
| 3 | Alle Ressourcen verfallen → Showdown, 2 Siege nötig. |
| > 3 | Gefangen. |

**Showdown (Bluff-Duell):** Versteckter und Such-Team (gemeinsam) wählen geheim *Sprint*, *Verstecken* oder *Ablenken*. Sprint schlägt Ablenken, Ablenken schlägt Verstecken, Verstecken schlägt Sprint. Gleichstand wird wiederholt. Der Versteckte braucht die nötigen Siege, bevor er einmal verliert.
