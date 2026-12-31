# r-worktime


**Zeiterfassung & Überstundenverwaltung** - Importiert Timing JSON-Exports und trackt automatisch deine Überstunden.

## Features

- ⏱️ **Erfassen** - Timer und Nachträge für Arbeit und Privates, mit API und MCP-Server
- 📊 **Import** - JSON-Daten aus Timing App importieren oder direkt per Timing-API synchronisieren
- ⏰ **Überstunden** - Automatische Berechnung von Plus-/Minusstunden
- 📅 **Wochenansicht** - Detaillierte Aufschlüsselung nach Kalenderwochen
- 📈 **Statistiken** - Historische Trends und Monatsübersichten
- 🌙 **Dark Mode** - Augenschonendes UI für späte Arbeitsstunden

## Tech Stack

Next.js 15 • TypeScript • Prisma • PostgreSQL • Tailwind CSS • NextAuth

## Setup

```bash
# Installation
pnpm install

# Datenbank einrichten
pnpm db:push
pnpm db:seed

# Entwicklung
pnpm dev
```

## Umgebungsvariablen

```env
DATABASE_URL="postgresql://..."
NEXTAUTH_SECRET="..."
NEXTAUTH_URL="http://localhost:3000"
TIMING_TOKEN_ENCRYPTION_KEY="..."   # openssl rand -base64 32, für den Timing-Sync
TIMING_SYNC_SCHEDULER="on"          # "off" schaltet den Hintergrund-Sync (Timing und Kalender) ab
CALENDAR_FEED_HOSTS="timewarp.innoq.io"  # erlaubte Hosts für den Kalender-Feed, kommagetrennt
REGISTRATION_ENABLED="false"        # "true" erlaubt neue Accounts über /register
TRUSTED_PROXY_HOPS="1"              # Proxys vor der App: 1 = nur Traefik, 2 = Cloudflare und Traefik
ANTHROPIC_API_KEY="..."             # optional: Button „KI-Vorschlag“ beim Nachtragen; sendet Fenstertitel und URLs des Zeitraums an Anthropic
OTEL_EXPORTER_OTLP_ENDPOINT=""      # optional: OTLP-HTTP-Empfänger für Traces, z. B. http://otel-gateway:4318
OTEL_SERVICE_NAME="worktime"        # Service-Name der Traces
LOG_FORMAT=""                       # "json": eine JSON-Zeile je Log mit trace_id/span_id
```

## Tracing (OpenTelemetry)

Ohne `OTEL_EXPORTER_OTLP_ENDPOINT` ist das Tracing aus: nichts wird gesendet, die App
verhält sich wie vorher. Mit Endpunkt startet der Node-Server (`src/instrumentation.ts`,
`src/lib/telemetry/`) einen Exporter für OTLP über HTTP/protobuf (`<endpunkt>/v1/traces`),
Batch-Export, beim Herunterfahren (SIGTERM) wird der letzte Batch noch gesendet.
`OTEL_SDK_DISABLED=true` schaltet es trotz Endpunkt ab.

Gesendet werden:

- **Eingehende Anfragen**: der Server-Span von Next.js, Elternkontext aus `traceparent`
  (W3C TraceContext), Name und `http.route` als Route-Template (`GET /api/time-entries/[id]`),
  bei 5xx Status `error`.
- **Datenbank**: Prisma-Spans (`prisma:client:operation`, `prisma:client:db_query` mit SQL
  samt Platzhaltern, ohne Werte).
- **Ausgehendes fetch** (Timing-API, Kalender-Feed, Feiertage, Anthropic): ein Span je Aufruf,
  `traceparent` wird weitergereicht.
- **Hintergrundläufe**: je Scheduler-Tick ein eigener Root-Span `scheduler tick` mit
  `timing-sync`/`calendar-sync` darunter.
- **Fehler**: `console.error` mit einem `Error` innerhalb eines Spans hängt ein Event
  `exception` an und setzt Status `error`.

Nicht gesendet werden Query-Strings, Request- und Response-Bodies, Header und Tokens.
Pfade eingehender Anfragen stehen als Route-Template da, ausgehende URLs nur mit Schema und
Host (der Kalender-Feed trägt sein Geheimnis im Pfad), URLs in Fehlermeldungen werden
gekürzt, Meldungen von Prisma-Fehlern (sie zitieren die Abfrage samt Werten) entfallen.

`LOG_FORMAT=json` stellt `console.*` auf eine JSON-Zeile je Aufruf um
(`{"time","level","msg","trace_id","span_id"}`); Grafana springt über `trace_id` zum Trace.
Ohne die Variable bleibt das Log Text wie bisher, deshalb ist JSON ein Schalter und kein
Standard: lokal und in fremden Installationen ändert sich nichts.

## Verwendung

1. **Login** über `/login`. Neue Accounts nur mit `REGISTRATION_ENABLED="true"` über `/register`
2. **Timing verbinden** unter `/settings/timing` oder **Timing-Export hochladen** unter `/upload`
3. **Überstunden prüfen** im Dashboard
4. **Arbeitszeiten konfigurieren** in den Einstellungen

## Timing-Sync

Statt JSON-Dateien zu exportieren, kann r-worktime deine Zeiteinträge direkt über die
[Timing Web API](https://web.timingapp.com/docs/) abgleichen.

**Einrichten**

1. Auf dem Server `TIMING_TOKEN_ENCRYPTION_KEY` setzen (32 Byte, base64 oder hex):
   `openssl rand -base64 32`. Ohne Schlüssel lässt sich kein Token speichern.
2. In Timing unter [Integrations → API Keys](https://web.timingapp.com/integrations/tokens)
   einen persönlichen API-Key erzeugen.
3. In r-worktime unter **Einstellungen → Timing-Sync** (`/settings/timing`) den Key
   speichern, „Verbindung testen“ klicken und Auto-Sync einschalten. Welche Projekte
   Arbeit sind, steht unter **Einstellungen → Erfassung & API** (Arbeits-Wurzeln).

**Was abgeglichen wird**

- Der Sync zeichnet alle abgeschlossenen Einträge auf; laufende Timer bleiben außen vor.
  Ob ein Eintrag Arbeit ist, entscheiden die Arbeits-Wurzeln aus **Erfassung & API**
  (Default `Work`), dieselbe Regel wie bei der direkten Erfassung. Der Vergleich läuft
  segmentweise: `Work` passt auf `Work ▸ Kunde A`, aber nicht auf `Workshop`.
- Einträge unter den Wurzeln landen als Arbeitszeit im Saldo, alle anderen (auch ohne
  Projekt) als private Zeit. Liegen Urlaubs- oder Krankheitsprojekte außerhalb der
  Wurzeln, nimm sie als eigene Wurzel auf – sonst fehlen sie im Überstundensaldo.
- Private Einträge, die schon von Hand oder aus einer anderen Quelle mit derselben
  Timing-ID existieren, überschreibt der Sync nicht; er zählt sie als Konflikt.
- Jeder Lauf holt ein rollierendes Fenster (Default: die letzten 35 Tage, in
  Europe/Berlin-Kalendertagen) vollständig neu und vergleicht es mit der Datenbank:
  neue Einträge werden angelegt, geänderte aktualisiert, in Timing gelöschte entfernt.
  Schlüssel ist die Timing-ID (`self`), gespeichert als `externalId`.
- An Tagen, für die der Sync Einträge liefert, ersetzt er Einträge aus Datei-Importen.
  Manuelle Einträge, Feiertage, Bulk-Fill und der Anfangs-Saldo bleiben unberührt.
- Über „Zeitraum nachholen“ lässt sich ein längerer Zeitraum (bis 400 Tage) abgleichen,
  z. B. das ganze Jahr. Abgefragt wird in Monatsabschnitten.
- Schlägt ein Lauf fehl (Token ungültig, Rate-Limit, Netzwerk), wird nichts geschrieben;
  der Fehler steht auf der Einstellungsseite.

**Feiertage in Timing**

Unter Einstellungen › Timing-Sync › „Feiertage in Timing“ wählst du ein Timing-Projekt
(z. B. `Work ▸ INNOQ ▸ Feiertag`) und schaltest den Eintrag ein. Jeder Sync trägt dann
importierte Feiertage (Einstellungen › Arbeitszeit, laufendes und nächstes Jahr) in
Timing ein, sobald der Feiertag begonnen hat – 08:00 plus Tagessoll, nicht abrechenbar.
Timing nimmt keine Einträge in der Zukunft an. Es gelten nur Feiertage ab dem Tag des
Einschaltens. Ein vorhandener Eintrag im Projekt am selben Tag wird übernommen statt
verdoppelt; die Timing-ID hängt danach am Feiertag, und der Sync lässt ihn in Ruhe.
Der Projektname sollte „Feiertag“ enthalten, damit fremde Einträge darin nicht als
Arbeitszeit zählen.

**Hintergrund-Sync**

`src/instrumentation.ts` startet im Node-Server einen Scheduler, der alle 5 Minuten
prüft, welche Verbindungen fällig sind (Intervall pro Nutzer einstellbar, Default
stündlich). Er läuft im App-Prozess, ein externes Job-System ist nicht nötig. Mit
`TIMING_SYNC_SCHEDULER=off` bleibt nur der manuelle Sync. Pro Nutzer läuft immer nur ein
Sync gleichzeitig.

Derselbe Scheduler startet auch den stündlichen Kalender-Abgleich (Timewarp-Feed,
Einstellungen › Kalender). `TIMING_SYNC_SCHEDULER=off` schaltet ihn mit ab; dann gleicht
nur noch „Jetzt abgleichen“ in den Einstellungen ab.

**Sicherheit**

Der API-Key wird mit AES-256-GCM verschlüsselt in der Tabelle `timing_integrations`
gespeichert (nicht in den Benutzereinstellungen, damit Backups und Exporte ihn nicht
enthalten). Er wird nie geloggt und nie an den Browser zurückgegeben – angezeigt werden
nur die letzten vier Zeichen.

**Mögliche Erweiterung:** Timing bietet OAuth (Dynamic Client Registration, Scope
`mcp:use`) bisher nur für seinen MCP-Server an. Ob solche Tokens auch für die REST-API
gelten, ist nicht dokumentiert – deshalb nutzt r-worktime vorerst den persönlichen
API-Key.

**Manuelle Korrekturen**

Bearbeitest du einen Eintrag aus Timing (Sync oder Datei-Import mit Timing-ID), gilt er
danach als manuell: Sync und Datei-Import überschreiben ihn nicht mehr und legen ihn auch
nicht doppelt an. Alte Datei-Importe ohne Timing-ID lassen sich nicht zuordnen – deren
Korrekturen ersetzt der nächste Sync oder Import dieses Tages.

### Hinweise zum Update

- **Überstundensaldo:** Einträge ohne Beschreibung (z. B. Urlaub aus älteren
  Timing-Importen ohne Titel, manuelle Einträge ohne Text) fielen bisher still aus der
  Saldo-Berechnung. Jetzt zählen sie mit – der angezeigte Saldo kann sich nach dem Update
  daher einmalig ändern. Betroffene Einträge zeigt
  `SELECT type, count(*), sum(duration) FROM time_entries WHERE description IS NULL GROUP BY type;`
- **Alte Backups** (vor diesem Update) kennen keine Quelle. Beim Wiederherstellen gelten
  die Regeln der Migration (Saldo-Marker → Saldo, Feiertag → Feiertag, sonst manuell).
  Frühere Datei-Importe sind darin nicht erkennbar und werden als manuelle Einträge
  wiederhergestellt; Sync oder Datei-Import ersetzen sie dann nicht. Überschreibt ein
  Alt-Backup einen vorhandenen Eintrag, bleiben dessen Quelle und Timing-ID erhalten.
- **Stundenzettel:** Bei manuellen, Bulk-Fill- und Feiertags-Einträgen zählt die
  eingetragene Dauer, nicht die Spanne zwischen Start und Ende.

## Eigene Erfassung

r-worktime erfasst Zeit auch selbst, ohne Timing: unter **Erfassen** (`/track`) per Timer oder
als Nachtrag, für Arbeit und Privates.

- **Projekte** bilden einen Baum (Tabelle `projects`). Einträge verweisen über ihren
  Projektpfad (`Work ▸ Kunde A`) darauf. Umbenennen oder Verschieben zieht die Pfade aller
  Einträge mit. Den alten Pfad merkt sich das Projekt für den Timing-Sync, damit der die
  Umbenennung nicht zurückdreht. Pfade aus Sync, Import oder Kalender werden beim Auflisten
  automatisch zu Projekten. API: `GET/POST /api/tracking/projects`,
  `PATCH /api/tracking/projects/<id>` (Name, Eltern, Farbe, Archiv, Arbeit, Bereich).
- **Arbeit oder privat** entscheidet das Projekt: Ein als Arbeit markiertes Projekt ist eine
  Arbeits-Wurzel, alles darunter ist Arbeit (ohne Markierung gilt `Work`). Arbeit landet in
  `time_entries` und zählt für Überstunden und Stundenzettel, alles andere in
  `personal_entries`. Ändert ein Umschalten oder Verschieben die Zuordnung bestehender
  Einträge, kommt erst eine Vorschau (`status: "needs_confirmation"` mit Stunden); mit
  `confirm: true` wandern die Einträge. Abwesenheiten, Feiertage und Krankmeldungen bleiben
  dabei, wo sie sind.
- **Lebensbereiche** (Tabelle `life_areas`) gruppieren Projekte, etwa „Arbeit“, „Sport“ oder
  „Familie“. Ein Bereich lässt sich auf jeder Ebene setzen; ein Projekt ohne eigenen Bereich erbt
  den des nächsten Vorfahren. Pfade bleiben unverändert. Zunder
  schickt seine Bereiche per `PUT /api/tracking/areas` mit
  `{"areas": [{"zunderAreaId", "name", "sort", "archived"}]}`. Die Liste ist vollständig;
  fehlende Bereiche werden archiviert. Zugeordnet wird beim Projekt (Einstellungen →
  Erfassung & API, oder `areaId` am `PATCH`). Picker und Projektliste gruppieren danach.
  Abfrage: `GET /api/tracking/areas` (`?archived=1` mit archivierten).
- **Ziele** (Tabelle `life_goals`) spiegeln die Zunder-Ziele. Zunder schickt die vollständige
  Liste per `PUT /api/tracking/goals` mit `{"goals": [{"zunderGoalId", "name", "emoji", "lead",
  "leadPerWeek", "state", "startsOn", "endsOn", "rank", "projects", "doneByWeek"}]}`; fehlende
  Ziele werden gelöscht. Die Lebenszeit-Woche zeigt aktive Ziele (im Zeitraum) und
  abgeschlossene mit Zügen in der Woche, gruppiert nach Bereich: Züge aus `doneByWeek`, Ist-Zeit
  aus den Einträgen auf genau den Projektpfaden des Ziels (wie Zunders Zielstunden, ohne
  Unterprojekte). Der Bereich folgt aus den Pfaden. Daten: `GET /api/tracking/life/goals?date=`.
  Ziele gehören nicht ins Backup; Zunder schickt sie beim nächsten Start oder bei der nächsten
  Änderung neu.
- **Lebenszeit** (`/life`, Startseite) zeigt die Woche nach Bereich: Summe, Arbeit und
  Privat, je Bereich die Stunden mit dem Schnitt der vier Wochen davor, je Tag die größten
  Bereiche. Ein Bereich öffnet seinen Verlauf über zwölf Wochen und seine Projekte der letzten
  vier Wochen. Gezählt werden private Einträge und Arbeit (`WORK`, `OVERTIME`); Urlaub, Krank,
  Feiertag, Überstundenabbau und der Anfangssaldo nicht. Daten: `GET /api/tracking/life?date=`
  und `GET /api/tracking/life/areas/{id}?date=` (`none` = ohne Bereich).
- **Unerfasst:** Die Woche zählt je Tag die Aktivität ohne Eintrag (vom Agenten am Mac und
  iPhone, Arbeit wie Privates) und verlinkt auf `/track?date=`, wo die Blöcke mit Vorschlag
  samt Lebensbereich stehen.
- **Regeln für Vorschläge:** Beim Nachtragen eines Blocks lässt sich App oder Website merken.
  Macht sie mehr als die Hälfte eines späteren Blocks aus, schlägt er das Projekt vor (Website vor
  App). Regeln hängen an der Projekt-ID, überstehen also Umbenennen und Verschieben; Liste und
  Löschen unter Einstellungen → Erfassung, API `GET/POST /api/tracking/rules`,
  `DELETE /api/tracking/rules/{id}`. Sie sind Teil des Backups.
- **Regeln für Assistenten:** ein Markdown-Text unter Einstellungen → Erfassung & API
  (höchstens 20.000 Zeichen) mit den eigenen Konventionen fürs Erfassen, etwa Mindeststunden,
  Titel, Projekte und Billing. KI-Assistenten lesen ihn per MCP `context_read` und ersetzen ihn
  nach Zustimmung per `context_write`. Er ist Teil des Backups; ein älteres Backup ohne ihn lässt
  den bisherigen Text stehen.
- **Timer:** höchstens einer läuft; ein neuer Start stoppt den alten. Unter einer Minute wird
  beim Stoppen nichts gespeichert.
- Eingetragen, geändert und gelöscht werden nur selbst angelegte Einträge. Was aus Timing, dem
  Feiertagsimport oder dem Auffüllen kommt, bleibt unangetastet.

### API und MCP

Unter Einstellungen → Erfassung & API legst du einen Token an (`rwt_…`, nur einmal sichtbar,
gespeichert wird der SHA-256-Hash). Mit `Authorization: Bearer <token>`:

| Methode | Pfad | Zweck |
|---|---|---|
| GET / POST | `/api/tracking/entries?from=&to=` | Einträge eines Zeitraums (Berlin-Tage) / anlegen |
| PATCH / DELETE | `/api/tracking/entries/:id` | ändern (ID bleibt) / löschen |
| GET / POST / DELETE | `/api/tracking/timer` | Status / starten / stoppen |
| GET | `/api/tracking/projects` | bekannte Projektpfade |
| GET | `/api/tracking/summary?from=&to=` | Minuten gesamt, nach Art, Ebene, Projekt |
| GET / PUT | `/api/tracking/context` | Regeln für Assistenten lesen / ersetzen (`{ content }`) |

Zeiten als ISO 8601 mit Offset (`2026-01-05T09:00:00+01:00`), Projektpfade mit ` ▸ `.

Derselbe Funktionsumfang steht als MCP-Server (Streamable HTTP) unter `/api/mcp` bereit.
Clients melden sich per OAuth 2.1 an (dynamische Registrierung, PKCE S256, Zustimmung im
Browser), etwa claude.ai als Connector oder Claude Code:

```bash
claude mcp add --transport http r-worktime https://<host>/api/mcp
```

`<host>` muss die Adresse aus `NEXTAUTH_URL` sein: Sie steht als Issuer und Ressource in den
Metadaten unter `/.well-known/`. Access-Tokens gelten eine Stunde und nur für `/api/mcp`,
Refresh-Tokens 30 Tage mit Rotation. Verbundene Apps lassen sich unter Einstellungen →
Erfassung & API trennen. Ein API-Token geht weiterhin per
`--header "Authorization: Bearer <token>"`.

Ist die Instanz öffentlich erreichbar: `REGISTRATION_ENABLED` aus lassen. Nach zehn falschen
Passwörtern je E-Mail-Adresse und IP (oder 50 je Adresse) sperrt die Anmeldung für eine
Viertelstunde. Die IP liest die App aus `X-Forwarded-For`, von rechts gezählt um
`TRUSTED_PROXY_HOPS` Stellen. Hinter Cloudflare und Traefik ist das `2`, sonst gilt die IP
des Cloudflare-Knotens und die Sperre trifft alle, die über ihn kommen. Der Server sollte
dann nur über Cloudflare erreichbar sein: Wer ihn direkt anspricht, kann die IP-Angabe
fälschen, die Grenze je Adresse bleibt aber.

### Bildschirm-Aktivität

Für Omarchy (Linux) gibt es einen eigenen Agenten in [`agent-linux/`](agent-linux/README.md).
Der lokale Agent in [`agent/`](agent/README.md) (Menüleisten-App, DMG unter den Releases
`agent-v…`, aktualisiert sich selbst) zeichnet App, Fenstertitel und URL am Mac und
die iPhone-Bildschirmzeit auf und schickt sie per Token an `POST /api/tracking/activities`.
Abfragen: `GET /api/tracking/activities?from=&to=&search=a|b` (Suche in App, Titel und Pfad)
und `GET /api/tracking/activities/hours?date=` (pro Stunde und Gerät, Top-3-Apps), per MCP als
`activities_list` und `activity_hours`. Aktivität ist ein Rohsignal und zählt nirgends als
Arbeitszeit.

### Git-Aktivität

Derselbe Agent liest auf Wunsch das HEAD-Reflog lokaler Repos (Commits des eigenen Autors
und Branch-Wechsel, nur Metadaten) und schickt die Ereignisse an
`POST /api/tracking/git-events` (`{"events": […]}`, höchstens 500 je Stapel, gleiche `id`
überschreibt; ein leerer Stapel meldet nur, dass der Collector läuft). Der Server bewahrt sie
60 Tage auf. Abfragen: `GET /api/tracking/git-events?from=&to=&repo=&ticket=` (Rohereignisse)
und per MCP `git_activity`: Sitzungen je Tag mit Repo, Branch, Ticket, zugeordnetem Projekt
und Commits, dazu `collectorLastSeen`, um „nichts gearbeitet“ von „Mac aus“ zu unterscheiden.
Eine Sitzung sind zusammenhängende Ereignisse eines Repos auf demselben Branch; sie endet am
letzten Commit oder am Wechsel auf einen anderen Branch, mehr als 90 Minuten ohne Ereignis
teilen sie. Nach einem Checkout ohne Folgeereignis gelten höchstens 90 Minuten als Arbeit auf
dem Branch. Einrichtung (Ordner, Projekt-Zuordnung, Ticket-Muster) im
[Agenten](agent/README.md#git-aktivität).

Das Session-Journal von Claude Code (Tagesdateien `<sphäre>/JJJJ-MM-TT.md`) nimmt
`POST /api/tracking/journal` mit API-Token an: `{"files": ["<Markdown>", …]}`, je Datei werden
die Einträge des Tags ersetzt. Bei uns schickt das Vault Cockpit jede geänderte Datei.
„Erfassen“ zeigt die Sessions beim passenden Block, und der KI-Vorschlag nimmt sie als
Kontext. Den Vorschlag rechnet erst der Button, nie im Voraus.

### Reise-Tracking

Erkannte Fahrten werden ohne Knopfdruck als Reisezeit gebucht (Epic RWT-12). Eingerichtet wird
alles unter **Einstellungen → Reisen**:

- **Skoda:** Mit E-Mail und Passwort der MySkoda-App verbinden. Das Passwort geht nur einmal an
  Skoda; gespeichert wird der Refresh-Token, verschlüsselt mit `TIMING_TOKEN_ENCRYPTION_KEY`.
  Der Scheduler holt alle 30 Minuten die Fahrten der letzten 7 Tage (bekannte Fahrten bleiben
  unverändert). Der Client in `src/lib/skoda/` ist nach
  [myskoda](https://github.com/skodaconnect/myskoda) 2.17.3 nachgebaut; ändert Skoda die
  Anmeldung, zuerst dort nachsehen.
- **Orte:** Zuhause und Arbeitsorte mit Radius, am einfachsten aus einer Fahrt übernommen.
  Liegt Start oder Ziel an einem Arbeitsort oder ist der Tag als Reisetag markiert, wird die
  Fahrt Arbeit (`not_billable`), sonst private Zeit. Titel wie „Fahrt nach Bruchsal (SEW)“ und
  „Rückfahrt von Bruchsal (SEW)“.
- **Projekte:** Standard `Work ▸ INNOQ ▸ 🚂 Reisezeit` und `Personal`.
- **iPhone:** Die App „Reisen“ in `ios/` (siehe `ios/README.md`) schickt Standort und
  Bewegungsart per API-Token an `POST /api/tracking/movement` (`GET` mit `from`/`to` liefert
  sie zurück, `GET /api/tracking/movement/devices` zeigt die Geräte). Genaues GPS läuft nur
  unterwegs.
- **Reisen erkennen:** Der Scheduler zerlegt die iPhone-Punkte alle 30 Minuten (letzte 3 Tage,
  nur Abschnitte, die seit 45 min vorbei sind) in Abschnitte: unterwegs heißt Core Motion
  „Fahrzeug“ oder über 25 km/h, Halte bis 10 min gehören dazu. Dann in fester Reihenfolge:
  **Flug** (über 250 km/h bei mindestens 100 km), **Auto** (Skoda-Fahrten werden
  herausgeschnitten, die bucht Skoda), **Zug** (Bahnhof an Start und Ende, oder Halte-Muster:
  mindestens zwei und die Mehrheit der Halte von 45 s bis 10 min unterwegs lagen an
  Bahnhöfen, etwa wenn man am Bahnhof abgeholt wurde), sonst **unklar**.
  Bahnhöfe und Flughäfen kommen aus OpenStreetMap über die öffentliche Overpass-API; dorthin
  gehen nur Start-, End- und höchstens sechs Haltepunkte, auf rund 100 m gerundet. Ist Overpass nicht erreichbar,
  bleibt die Reise unklar und wird beim nächsten Lauf nachgebessert. Verkehrsmittel und Zweck
  lassen sich in der Fahrtenliste korrigieren und bleiben dann so.
- **Fahrten:** die letzten 14 Tage mit Status; Dienstreise, privat oder ignorieren per Auswahl.
  Eine Korrektur bucht den Eintrag neu und überlebt jeden neuen Abruf.

Gebucht wird auf 5 Minuten nach außen gerundet, Quelle `TRAVEL`. Nicht gebucht werden Fahrten
unter 5 Minuten und Fahrten, die schon zur Hälfte von anderen Einträgen gedeckt sind (etwa eine
von Hand nachgetragene Anreise). Der Timing-Sync lässt diese Einträge in Ruhe.

Für Skripte und die spätere iPhone-App gibt es dieselben Daten per API-Token:
`GET`/`POST /api/tracking/trips` (`{"source": "skoda" | "phone", "trips": […]}`),
`PATCH /api/tracking/trips/:id` und `GET`/`PUT /api/tracking/travel-places`. Am MCP-Server
(`/api/mcp`) gibt es fürs Tages-Review `trips_list` und `trip_classify`.

## Urlaubsplaner

Unter **Urlaubsplaner** (`/vacation`, Tastenkürzel `g l`) planst du Urlaub für das laufende
und das nächste Jahr. Gebucht wird weiterhin in Timewarp; der Planer rechnet voraus:

- **Jahreskalender** mit Wochenenden, Feiertagen, gebuchtem Urlaub und deinen Entwürfen.
  Zeitraum per Klick auf ersten und letzten Tag oder durch Ziehen wählen, Pfeiltasten und Esc
  funktionieren auch.
- **Sofortrechnung:** Urlaubstage, freie Tage am Stück (inklusive angrenzender Wochenenden,
  Feiertage und gebuchtem Urlaub) und was danach vom Anspruch übrig bleibt.
  Heiligabend und Silvester kosten an Arbeitstagen nur einen halben Urlaubstag.
- **Brückentage:** Vorschläge mit höchstens vier Urlaubstagen und mindestens doppeltem
  Gewinn, z. B. „Fr 07.05. · 1 Urlaubstag → 4 Tage frei“. Ein Klick übernimmt sie als Auswahl.
- **Entwürfe:** mit Notiz merken, ändern, löschen. Sobald der Kalender-Abgleich die Tage aus
  Timewarp kennt, steht der Entwurf auf „In Timewarp gebucht“.
- **Beantragen:** „In Timewarp beantragen“ kopiert den Zeitraum und öffnet Timewarp. Mit einer
  Extension, die Abwesenheiten kann, schickt „An Extension senden“ den Entwurf direkt an sie –
  siehe [docs/extension-timewarp.md](docs/extension-timewarp.md).

## Projekt-Struktur

```
src/
├── app/          # Next.js App Router & API Routes
├── components/   # React Komponenten
├── services/     # Business Logic
├── lib/          # Utils & Helpers
└── types/        # TypeScript Definitionen
```

## Drittsoftware

Die Linienfiguren in den Leerzuständen stammen aus [hairline](https://hairline.lucasmarkes.com) von Lucas Marques (MIT-Lizenz). Der Lizenztext wird mit der App ausgeliefert: [`public/third-party-notices.txt`](public/third-party-notices.txt), im Betrieb unter `/third-party-notices.txt`.

---

**Status:** In aktiver Entwicklung
**Lizenz:** Private
