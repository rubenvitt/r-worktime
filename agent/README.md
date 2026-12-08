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

- **Git (optional):** Commits und Branch-Wechsel aus lokalen Repos, siehe
  [Git-Aktivität](#git-aktivität).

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

## Git-Aktivität

Bildschirm-Aktivität zeigt, dass die IDE offen war, aber nicht, an welchem Ticket. Der Agent
liest deshalb auf Wunsch das HEAD-Reflog lokaler Repos und schickt daraus zwei Arten von
Ereignissen: **Commits** des eigenen Autors (auch per `--amend` ersetzte und selbst erzeugte
Merges; keine Rebase-, Pull- oder Cherry-Pick-Einträge) und **Branch-Wechsel**. Der Server
macht daraus Sitzungen (MCP `git_activity`).

Einschalten: Menü → **Server einrichten …** → „Git-Aktivität aus diesen Ordnern“, oder
`configure --git-roots ~/dev`. Alles Weitere steht im Abschnitt `git` der
`~/Library/Application Support/r-worktime-agent/config.json` (danach App neu starten):

```json
{
  "server": "https://<dein-host>",
  "git": {
    "roots": ["~/dev"],
    "exclude": ["forks/*", "archiv"],
    "authors": ["ich@firma.example"],
    "projects": [
      { "match": { "remote": "dev.azure.com/kunde/*" }, "project": "Work ▸ Kunde ▸ Projekt" },
      { "match": { "repo": "intern-tool" }, "project": "Work ▸ Intern ▸ Tool" },
      { "match": { "remote": "github.com/ich/*" }, "project": "Personal" }
    ],
    "tickets": [{ "match": { "remote": "gitlab.com/*" }, "message": ["#(\\d+)"] }],
    "runAt": ["16:30"]
  }
}
```

| Feld | Bedeutung |
|---|---|
| `roots` | Ordner, die bis Tiefe 4 nach Repos durchsucht werden (einmal am Tag oder wenn sich der Ordner ändert). Leer = aus. Versteckte Ordner, `node_modules` und Repos in Repos werden übersprungen. |
| `exclude` | Muster gegen den Pfad relativ zum Ordner oder den Namen; `*` steht für beliebig viele Zeichen (auch `/`), `?` für eines. Ausgeschlossenes wird nie gelesen. |
| `authors` | Eigene Autor-Adressen. Zusätzlich gilt immer `user.email` des jeweiligen Repos; Commits anderer Autoren werden nie übernommen. |
| `projects` | Repo → Projektpfad, der erste Treffer gewinnt. `remote` ist Host/Pfad ohne Schema, Zugangsdaten und `.git` (Azure DevOps: `dev.azure.com/<Org>/<Projekt>/<Repo>`), `repo` der Ordnername. |
| `tickets` | Eigene Ticket-Muster (reguläre Ausdrücke, erste Klammergruppe = Ticket) für passende Repos; ohne `match` für alle. Standard: Nummer mit 4 bis 6 Ziffern aus dem Branch (`feature/13769-…`), sonst `AB#13769` oder `EHUB-13769` aus dem Betreff. |
| `runAt` | Zusätzliche feste Läufe als `HH:mm` (Standard `16:30`), neben dem Lauf alle 15 Minuten. |

Gesendet werden nur Metadaten: Zeitpunkt, Repo-Name, Pfad relativ zum Ordner, Remote,
Branch, Ticket, Commit-Hash und der Betreff (höchstens 120 Zeichen). Keine Diffs, keine
Dateinamen, keine Commit-Texte, keine absoluten Pfade. Fällt Netz oder Server aus, warten die
Ereignisse in `git-queue.json` neben `queue.json`. Jeder Lauf meldet sich beim Server, auch
ohne neue Ereignisse; `Pausieren` hält auch das an.

Zum Prüfen der Einrichtung zeigt `git-scan --days 2` (siehe [Kommandozeile](#kommandozeile)),
was gesammelt würde, ohne zu senden.

Liegen die Repos unter Dokumente, Schreibtisch oder Downloads, fragt macOS beim ersten Lauf
nach dem Zugriff auf den Ordner.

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
"$AGENT" configure --server https://<dein-host> [--no-titles] [--no-screen-time] [--git-roots ~/dev]
"$AGENT" set-token    # Token auf der Standardeingabe
"$AGENT" run          # aufzeichnen ohne Menüleiste
"$AGENT" git-scan     # Git-Aktivität der letzten 7 Tage als JSON, ohne zu senden (--days <n>)
```

## Prüfen

```bash
"$AGENT" doctor     # Berechtigungen, Token, Datenquellen; Bericht in ~/Library/Logs/r-worktime-agent/doctor.json
"$AGENT" selftest   # interne Logik
tail -f ~/Library/Logs/r-worktime-agent/agent.log
```

`doctor` aus einem Terminal zeigt die Berechtigungen des Terminals, nicht die der App.
Menü → **Diagnose schreiben** erzeugt denselben Bericht mit den Freigaben der App.
