# r-worktime-agent

Kleiner macOS-Agent, der die Bildschirm-Aktivität aufzeichnet und an r-worktime schickt:

- **Mac:** App im Vordergrund, Fenstertitel und Browser-URL (Safari und Chromium-Browser),
  alle 5 Sekunden abgetastet, gleiche Abschnitte zusammengefasst. Nach 3 Minuten ohne
  Eingabe gilt der Mac als untätig, wie bei Timing.
- **iPhone, iPad, Watch:** App-Nutzung aus der Bildschirmzeit, die macOS mit „Geräteübergreifend
  teilen“ in Biome ablegt (`~/Library/Biome/streams/restricted/App.InFocus/remote`). Gerät
  `ios:<ID>` für iPhone und iPad, `device:<ID>` für andere (Watch). App ist die Bundle-ID.
  Das Dateiformat (SEGB mit Protobuf) ist undokumentiert; abgeglichen mit Timing, das dieselbe
  Quelle liest. Ein neues oder wiederhergestelltes Gerät bekommt eine neue ID.

Aktivität ist ein Rohsignal: Sie zählt nirgends als Arbeitszeit. Abgeschlossene Abschnitte
liegen bis zur Annahme durch den Server in `~/Library/Application Support/r-worktime-agent/queue.json`.

## Installieren

1. `R-Worktime-Agent.dmg` vom neuesten Release `agent-v…` laden
   (<https://github.com/rubenvitt/r-worktime/releases>), öffnen und die App nach
   **Programme** ziehen.
2. App starten. Sie lebt in der Menüleiste (Uhr-Symbol) und meldet sich als Anmeldeobjekt an,
   startet also mit jeder Anmeldung.
3. Menü → **Server einrichten …**: Adresse und API-Token (Einstellungen → Erfassung & API).
   Der Token landet im Schlüsselbund.
4. Menü → **Bedienungshilfen öffnen …** (Fenstertitel) und **Festplattenvollzugriff öffnen …**
   (Bildschirmzeit anderer Geräte), dort „R-Worktime Agent“ erlauben.

Die Freigaben hängen an der Signatur (Developer ID) und bleiben über Updates erhalten.

## Updates

Die App fragt beim Start und alle 6 Stunden die GitHub-Releases ab. Gibt es ein neueres
`agent-v…` mit `R-Worktime-Agent.zip`, lädt sie es, prüft die Signatur (Developer ID des
Teams `H95J852PKP`, Bundle-ID `dev.rubeen.r-worktime-agent`), ersetzt sich selbst und startet
neu. Ein Archiv mit fremder oder fehlender Signatur wird verworfen. Status und Version stehen
im Menü.

## Bauen und veröffentlichen

```bash
scripts/package.sh 0.0.1          # ad hoc signiert, nur zum lokalen Testen (kein Auto-Update)
```

Der Workflow `.github/workflows/agent.yml` baut bei jedem PR, der `agent/` ändert, und lädt
DMG und ZIP als Artefakt hoch. Bei Push auf `main` signiert und notarisiert er zusätzlich und
veröffentlicht das Release `agent-v1.0.<Lauf>`. Dafür braucht das Repo diese Secrets, sonst
entsteht kein Release:

| Secret | Inhalt |
|---|---|
| `AGENT_SIGNING_CERT_P12_BASE64` | Zertifikat „Developer ID Application“ samt Schlüssel als .p12, base64 |
| `AGENT_SIGNING_CERT_PASSWORD` | Passwort der .p12 |
| `NOTARY_API_KEY_P8_BASE64` | App-Store-Connect-API-Key (Rolle Developer) als .p8, base64 |
| `NOTARY_API_KEY_ID` | Key-ID dieses Keys |
| `NOTARY_API_ISSUER_ID` | Issuer-ID aus App Store Connect → Integrationen |

## Kommandozeile

Mit Argumenten läuft dasselbe Programm ohne Menüleiste:

```bash
AGENT="/Applications/R-Worktime Agent.app/Contents/MacOS/r-worktime-agent"
"$AGENT" configure --server https://<dein-host> [--no-titles] [--no-screen-time] [--journal <ordner>]
"$AGENT" set-token    # Token auf der Standardeingabe
"$AGENT" run          # aufzeichnen ohne Menüleiste
```

## Session-Journal

Ist ein Journal-Ordner eingetragen (Menü → Einrichten oder `--journal`), schickt der Agent
alle 15 Minuten die geänderten Tagesdateien (`JJJJ-MM-TT.md`, auch in Unterordnern wie
`privat/` und `arbeit/`) der letzten 14 Tage an `/api/tracking/journal`. „Erfassen“ zeigt die
Claude-Sessions dann neben den Aktivitätsblöcken, und der KI-Vorschlag bekommt sie als
Kontext.

## Prüfen

```bash
"$AGENT" doctor     # Berechtigungen, Token, Datenquellen; Bericht in ~/Library/Logs/r-worktime-agent/doctor.json
"$AGENT" selftest   # interne Logik
tail -f ~/Library/Logs/r-worktime-agent/agent.log
```

`doctor` aus einem Terminal zeigt die Berechtigungen des Terminals, nicht die der App.
Menü → **Diagnose schreiben** erzeugt denselben Bericht mit den Freigaben der App.
