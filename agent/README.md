# r-worktime-agent

Kleiner macOS-Agent, der die Bildschirm-Aktivität aufzeichnet und an r-worktime schickt:

- **Mac:** App im Vordergrund, Fenstertitel und Browser-URL (Safari und Chromium-Browser),
  alle 5 Sekunden abgetastet, gleiche Abschnitte zusammengefasst. Nach 3 Minuten ohne
  Eingabe gilt der Mac als untätig, wie bei Timing.
- **iPhone:** App-Nutzung aus der Bildschirmzeit, die macOS mit „Geräteübergreifend teilen“
  lokal ablegt (`knowledgeC.db`). Neuere Systeme legen sie teils nur noch in Biome ab;
  `doctor` zeigt, welche Quelle auf deinem Mac Daten hat.

Aktivität ist ein Rohsignal: Sie zählt nirgends als Arbeitszeit. Abgeschlossene Abschnitte
liegen bis zur Annahme durch den Server in `~/Library/Application Support/r-worktime-agent/queue.json`.

## Einrichten

```bash
cd agent
swift build -c release
mkdir -p ~/.local/bin && cp .build/release/r-worktime-agent ~/.local/bin/

r-worktime-agent configure --server https://<dein-host>
r-worktime-agent set-token            # Token aus Einstellungen → Erfassung & API einfügen, Enter
r-worktime-agent install              # schreibt ~/Library/LaunchAgents/dev.rubeen.r-worktime-agent.plist
```

Dann in **Systemeinstellungen → Datenschutz & Sicherheit** für `~/.local/bin/r-worktime-agent`
erlauben:

- **Bedienungshilfen** für Fenstertitel
- **Festplattenvollzugriff** für die iPhone-Bildschirmzeit

und den Agenten starten (Befehl gibt `install` aus). Nach jedem Neubau verlangt macOS die
Berechtigungen erneut, weil sich die Signatur ändert.

Optionen bei `configure`: `--no-titles` schickt nur Apps (keine Fenstertitel, keine URLs),
`--no-screen-time` lässt das iPhone weg.

## Prüfen

```bash
r-worktime-agent doctor     # Berechtigungen, Token, Datenquellen; Bericht in ~/Library/Logs/r-worktime-agent/doctor.json
r-worktime-agent selftest   # interne Logik
tail -f ~/Library/Logs/r-worktime-agent/agent.log
```

`doctor` aus einem Terminal zeigt die Berechtigungen des Terminals, nicht die des Agenten.
Unter launchd gelten die Freigaben des Agenten selbst.
