# Lebenszeit in worktime

Stand: 06.12.2026, freigegeben.

## Ziel

worktime zeigt, wohin die ganze Zeit geht, über alle Lebensbereiche, und ob sie zu den
eigenen Zielen passt. Der Arbeitsteil bleibt, wie er ist: Saldo, Überstunden, Stundenzettel,
Abwesenheiten und Urlaubsplaner rechnen weiter nur mit Arbeitszeit.

## Entscheidungen

| Frage | Entscheidung |
|---|---|
| Wofür? | Rückblick und Steuerung. Keine Planung von Zeitblöcken. |
| Oberste Ebene | Lebensbereiche, gespiegelt aus der Aufgabenverwaltung (Zunder). |
| Ziele | Bleiben in Zunder. worktime liefert die Ist-Zeit. |
| Erfassung | Vorschläge aus Bildschirm-Aktivität und Kalender, die man bestätigt oder korrigiert. Timer und Nachtragen bleiben. |

## Was es schon gibt

- **Projektbaum** (`projects`) mit Arbeit-Flag: Ein Projekt mit `work` zählt samt Unterprojekten als Arbeit.
- **Private Einträge** (`personal_entries`) neben `time_entries`. Der Projektwechsel verschiebt Einträge zwischen beiden.
- **Summary** (`GET /api/tracking/summary`) über beide Tabellen, mit Minuten je Projektpfad.
  - Zunder liest daraus schon heute Stunden je Ziel und Woche: Ein Ziel nennt Projektpfade.
- **Agent** am Mac und iPhone: Bildschirm-Aktivität als Rohsignal.
- **Vorschlag** pro Block in „Erfassen“: Titel und Projektpfad.
  - Ob der Eintrag Arbeit oder privat ist, folgt aus dem Pfad.
  - Er rechnet nur auf Knopfdruck.

Lebenszeit ist also zum großen Teil schon erfasst. Es fehlen die Ebene „Lebensbereich“, eine
Ansicht über alles und Vorschläge, die auch private Zeit gut treffen.

## Modell

### Lebensbereich

Neue Tabelle `life_areas`:

| Feld | Bedeutung |
|---|---|
| `id`, `userId` | |
| `name`, `color`, `sort` | Anzeige |
| `zunderAreaId` | ID des Bereichs in Zunder, eindeutig je Nutzer, leer bei lokalen Bereichen |
| `archivedAt` | Archivierte Bereiche bleiben für alte Einträge sichtbar |

`projects.areaId` (optional) lässt sich auf jeder Ebene setzen. Ein Projekt ohne eigenen Bereich
gehört zum Bereich des nächsten Vorfahren, der einen hat. So kann `Work` ohne Bereich bleiben,
während `Work ▸ Arbeitgeber` und `Work ▸ Beratung` verschiedenen Bereichen angehören.

**Der Bereich ist ein Merkmal, kein Pfadteil.**
- Bestehende Pfade wie `Work ▸ Firma ▸ …` bleiben unverändert.
- Würde man den Bereich vorne an den Pfad hängen, müsste jeder Eintrag umgeschrieben werden. Außerdem wüchsen die Timing-Aliasse, und die Projektpfade in Zunder-Zielen brächen.
- Benennt Zunder einen Bereich um, ändert sich nur `life_areas.name`.

### Arbeit

Arbeit bleibt das `work`-Flag an Projekten. Ein Bereich gilt in der Anzeige als
Arbeitsbereich, wenn alle seine Projekte Arbeit sind. worktime schließt das nie aus dem Namen.

### Ohne Bereich

Projekte ohne Bereich (auch geerbt) erscheinen gesammelt unter „Ohne Bereich“. Die Zahl dort ist ein Hinweis
zum Zuordnen, kein Fehler.

### Backup

Das Backup nimmt `life_areas` und `projects.areaId` mit, der Restore stellt beides her. Das
baut auf dem Restore von Projekten und privaten Einträgen auf.

## Abgleich mit Zunder

Zunder ist die Quelle der Bereiche. Der Abgleich läuft in eine Richtung.

**Entschieden: Zunder schiebt.** Zunder kennt worktime schon (URL und API-Token für Timer
und Zielstunden). worktime hat dafür einen Endpunkt, den Zunder nach jeder Änderung an
Bereichen aufruft, außerdem einmal beim Einrichten:

```http
PUT /api/tracking/areas
Authorization: Bearer <API-Token>

{ "areas": [ { "zunderAreaId": "…", "name": "Sport", "sort": 0, "archived": false } ] }
```

- Die Liste ist immer vollständig. Der Aufruf ist idempotent und erkennt Bereiche an `zunderAreaId`.
- Bereiche aus Zunder, die in der Liste fehlen, werden archiviert, nicht gelöscht. Lokale Bereiche ohne `zunderAreaId` bleiben unberührt.
- Die Farbe pflegt worktime selbst, Zunder kennt keine.
- Antwort `200` mit den gespeicherten Bereichen (`id`, `zunderAreaId`, `name`, `sort`, `archived`).

**Ohne Zunder:** Bereiche lassen sich in worktime selbst anlegen. Ist Zunder verbunden,
sind Name und Reihenfolge dort nur lesbar.

## Ansichten

**Navigation**, zwei Abschnitte:

| Leben | Arbeit |
|---|---|
| Woche (neue Startseite) | Stundenzettel |
| Bereiche | Überstunden |
| Erfassen | Urlaubsplaner |
| Einträge | Probleme |
| | Berichte |

**Woche nach Bereich (Startseite)**
- Pro Tag ein gestapelter Balken nach Bereich, darunter die Summe je Bereich.
- Vergleich mit dem Schnitt der letzten vier Wochen.
- Unerfasste Stunden mit Aktivität fallen sichtbar auf.
- Die Arbeitszahlen der heutigen Übersicht (Saldo, Soll) stehen als eigene Karte daneben.

**Bereich**
- Projekte des Bereichs mit Zeit je Woche und Monat, dazu der Trend über zwölf Wochen.

**Picker**
- Der Projekt-Picker gruppiert nach Bereich. „Neu anlegen“ ganz oben im Baum fragt nach dem Bereich.

**Einstellungen**
- Die Projektverwaltung zeigt den Bereich je Projekt und lässt ihn auf jeder Ebene setzen oder erben.

## Erfassung

- **Lücken:** Erfassen zeigt Zeiten mit Aktivität, aber ohne Eintrag, auch für private Zeit. Bisher denkt die Ansicht vom Arbeitstag her.
- **Vorschlag:** Der Vorschlag kennt die Bereiche und die zuletzt benutzten Projekte je Bereich. Er bleibt auf Knopfdruck.
- **Regeln (später):** Aus bestätigten Vorschlägen werden einfache Zuordnungen, z. B. App oder Domain zu Projekt. Sie schlagen ohne Sprachmodell vor. Man sieht sie in den Einstellungen und kann sie löschen.

## Steuerung

- Zunder-Ziele nennen Projektpfade, und worktime liefert die Minuten (geht schon). Mit Bereichen kann ein Ziel künftig auch einen ganzen Bereich nennen.
- Zunder misst den Fortschritt in Zügen pro Woche, nicht in Stunden. worktime zeigt Zeit deshalb als Kontext und rechnet kein eigenes Soll.
- Später zeigt die Woche zu jedem Bereich die aktiven Zunder-Ziele mit der Ist-Zeit daneben.

## Phasen

1. **Bereiche:**
   - Tabelle und `areaId`
   - `PUT /api/tracking/areas` und der Push aus Zunder
   - Zuordnung der Projekte in den Einstellungen
   - Picker nach Bereich
   - Backup
2. **Woche und Navigation:**
   - Startseite „Woche nach Bereich“
   - Bereichsseite
   - Abschnitte Leben und Arbeit
3. **Erfassung:**
   - Lücken für private Zeit: „Unerfasst“ je Tag in der Woche, Link nach Erfassen
   - Vorschlag mit Bereichen: Bereich am Vorschlag und in der KI-Projektliste
   - Regeln aus Bestätigungen: „Merken“ beim Nachtragen, App oder Host → Projekt-ID (ein Umbau des Projektbaums bricht sie nicht), greifen ab mehr als der Hälfte eines Blocks
4. **Ziele:**
   - Zunder-Ziele mit Ist-Zeit in der Woche: Zunder schiebt Ziele samt Zügen je Woche (`PUT /api/tracking/goals`), worktime rechnet die Ist-Zeit aus den Projektpfaden
   - Ziele, die einen Bereich nennen: vorerst abgeleitet aus den Projektpfaden (entschieden 07.12.2026); ein eigenes Bereichsfeld am Zunder-Ziel nur bei Bedarf

Jede Phase ist ein eigener PR. Der Arbeitsteil wird in keiner Phase angefasst.

## Entschieden am 06.12.2026

- **Arbeit:** Welche Bereiche als Arbeit zählen, legt man über das `work`-Flag ihrer Projekte fest. Das geschieht einmal in den Einstellungen, nicht automatisch.
- **Abgleich:** Zunder schiebt (siehe oben).
- **Ziele:** worktime zeigt den Fortschritt in Zügen aus Zunder und die Ist-Stunden daneben.

## Auswertungen (07.12.2026)

Die Woche beantwortet neben „wohin ging die Zeit“ vier weitere Fragen, dazu ein Rückblick als Text:

- **Was kam zu kurz?** Bereiche, die vorher mindestens 30 Minuten je Woche hatten und seit mindestens 14 Tagen keine mehr, mit ihrem üblichen Umfang. Urlaub lässt dort auch die Arbeit erscheinen; das ist bewusst so.
- **Arbeit und Leben:** Anteil der Arbeit, Arbeit abends (Mo–Fr vor 6 und ab 18 Uhr) und am Wochenende, je mit dem Schnitt der Wochen davor.
- **Längerer Verlauf:** Quartal oder Jahr, gestapelt nach Bereich. Wochen deutlich über (×1,4) oder unter (×0,6) dem Median abgeschlossener Wochen sind markiert, die laufende Woche nie.
- **Muster:** Wochentag × Stunde über 13 Wochen und Blöcke unter 30 Minuten. Einträge werden an vollen Stunden in Berliner Zeit geteilt; Massen-Auffüllung hat erfundene Uhrzeiten und fehlt in Tageszeit-Auswertungen.
- **Rückblick:** Die KI schreibt aus den berechneten Zahlen (nicht aus Rohdaten) 2–4 Sätze. Er lädt nach der Woche im Hintergrund und liegt je Woche in `life_reviews` (Cache, nicht im Backup). Neu geschrieben wird, wenn sich die Eingabe ändert, in der laufenden Woche höchstens alle drei Stunden.
- **Phönix:** Zunder schickt nach den Zielen je Feuer (ISO-Woche) Feuer-Schritte und Flammen, jeweils erledigt/gesamt, und die beendeten Flammen-Minuten an `PUT /api/tracking/phoenix`. worktime ersetzt damit die Tabelle `life_phoenix_weeks`, zeigt die Karte „Phönix“ in der Woche und gibt die Zahlen in den KI-Rückblick. Flammen-Minuten zählen fürs Feuer der Flamme, auch wenn sie in einer anderen Woche brannte.
