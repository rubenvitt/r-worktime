# Reisen – iPhone-App für r-worktime

Sammelt Standort und Bewegungsart und schickt sie an `POST /api/tracking/movement`.
Daraus erkennt r-worktime Fahrten, Zug- und Flugreisen (Epic RWT-12).

- `TravelCore/`: plattformunabhängige Logik (Datenformat, Warteschlange auf der Platte,
  wann das genaue GPS läuft). Tests: `cd TravelCore && swift test`.
- `RWorktimeTravel/`: die SwiftUI-App (Core Location, Core Motion, Upload).
- `project.yml`: Xcode-Projekt für [XcodeGen](https://github.com/yonaskolb/XcodeGen).

## Aufs iPhone

1. `brew install xcodegen`, dann in `ios/`: `xcodegen generate`
2. `RWorktimeTravel.xcodeproj` öffnen, unter *Signing & Capabilities* das eigene Team wählen
   (bei Bedarf die Bundle-ID ändern), iPhone anschließen, Run.
3. In r-worktime unter *Einstellungen → Erfassung & API* einen API-Token anlegen.
4. In der App: Zahnrad → Server-Adresse, Token, Gerätename; dann „Reisen aufzeichnen“
   einschalten und Standort **Immer** erlauben.

Mit kostenlosem Apple-Account läuft eine selbst signierte App 7 Tage, mit bezahltem 1 Jahr.

## Akku

Immer aktiv sind nur Significant Location Changes und Visits (kaum Verbrauch, wecken die
App auch nach einem Neustart). Genaues GPS läuft nur, solange Core Motion „Fahrzeug“ meldet
oder das Tempo über 25 km/h liegt, und geht nach 10 Minuten Stillstand wieder aus.
Bewegungsarten liest die App aus dem Verlauf von Core Motion nach (bis 7 Tage).

## Daten

Punkte warten in `Application Support/movement-queue.json`, bis der Server sie annimmt
(höchstens 200 000, dann fällt das Älteste weg). Wiederholte Uploads sind folgenlos,
der Server überspringt bekannte Zeitstempel.
