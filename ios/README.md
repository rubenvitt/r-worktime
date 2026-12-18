# Reisen – iPhone-App für r-worktime

Sammelt Standort und Bewegungsart und schickt sie an `POST /api/tracking/movement`.
Daraus erkennt r-worktime Fahrten, Zug- und Flugreisen (Epic RWT-12).

- `TravelCore/`: plattformunabhängige Logik (Datenformat, Warteschlange auf der Platte,
  wann das genaue GPS läuft). Tests: `cd TravelCore && swift test`.
- `RWorktimeTravel/`: die SwiftUI-App mit drei Reitern:
  - **Heute:** Karte mit allen Strecken des Tages, darunter die Reisen; Tag vor und zurück.
  - **Monat:** Kilometer je Verkehrsmittel, Karte, alle Reisen.
  - **Aufzeichnung:** an/aus, Status, Einstellungen.
  Tipp auf eine Reise zeigt Route, Halte (ab 5 min) und den gebuchten Eintrag. Verkehrsmittel
  und Dienstreise/privat/ignorieren lassen sich dort ändern; die Änderung geht sofort per
  `PATCH /api/tracking/trips/:id` an r-worktime und bleibt bei späteren Läufen erhalten.
- `project.yml`: Xcode-Projekt für [XcodeGen](https://github.com/yonaskolb/XcodeGen).

## Aufs iPhone (TestFlight)

Jeder Merge nach `main`, der `ios/` ändert, baut die App, signiert sie und lädt sie zu TestFlight
hoch (`.github/workflows/ios.yml`, Job `testflight`). Die Build-Nummer ist die Laufnummer.
Fehlen Secrets, läuft nur der Simulator-Build und der Lauf zeigt einen Hinweis.

Einmalig einrichten:

1. developer.apple.com → Identifiers: App-ID `dev.rubeen.worktime.travel` registrieren.
2. App Store Connect → Apps → Neue App mit dieser Bundle-ID (Name z. B. „R-Worktime Reisen“).
3. Profiles: Provisioning-Profil **App Store Connect** für die App-ID, mit dem vorhandenen
   Zertifikat **Apple Distribution** (dasselbe wie bei PR Radar geht).
4. GitHub → Settings → Secrets and variables → Actions in `r-worktime`:

| Secret | Inhalt |
|---|---|
| `IOS_DISTRIBUTION_P12` | `base64 -i AppleDistribution.p12 \| pbcopy` |
| `IOS_DISTRIBUTION_PASSWORD` | Passwort des `.p12` |
| `IOS_PROVISIONING_PROFILE` | `base64 -i Reisen_App_Store.mobileprovision \| pbcopy` |
| `ASC_KEY_ID` | Key-ID eines App-Store-Connect-API-Keys (Rolle App Manager) |
| `ASC_ISSUER_ID` | Issuer-ID aus App Store Connect → Integrationen |
| `ASC_KEY_P8` | Inhalt der `.p8`-Datei (Klartext) |

Danach den Workflow unter *Actions → iOS-App (Reisen) → Run workflow* auf `main` starten oder den
nächsten Merge abwarten. Nach Apples Verarbeitung (10–30 min) in TestFlight installieren.

Zertifikat und Profil laufen nach einem Jahr ab. Ein neues SDK verlangt Apple über
`runs-on: xcode-NN` und `XCODE_MAJOR` im Workflow.

## Lokal über Xcode

1. `brew install xcodegen`, dann in `ios/`: `xcodegen generate`
2. `RWorktimeTravel.xcodeproj` öffnen, unter *Signing & Capabilities* das eigene Team wählen, Run.

## Einrichten in der App

1. In r-worktime unter *Einstellungen → Erfassung & API* einen API-Token anlegen.
2. In der App: Zahnrad → Server-Adresse, Token, Gerätename; dann „Reisen aufzeichnen“
   einschalten und Standort **Immer** erlauben.

## Akku

Immer aktiv sind nur Significant Location Changes und Visits (kaum Verbrauch, wecken die
App auch nach einem Neustart). Genaues GPS läuft nur, solange Core Motion „Fahrzeug“ meldet
oder das Tempo über 25 km/h liegt, und geht nach 10 Minuten Stillstand wieder aus.
Bewegungsarten liest die App aus dem Verlauf von Core Motion nach (bis 7 Tage).

## Daten

Punkte warten in `Application Support/movement-queue.json`, bis der Server sie annimmt
(höchstens 200 000, dann fällt das Älteste weg). Wiederholte Uploads sind folgenlos,
der Server überspringt bekannte Zeitstempel.
