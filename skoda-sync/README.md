# skoda-sync

Holt die Fahrten des Skoda über [myskoda](https://github.com/skodaconnect/myskoda) (inoffizielle
API der MySkoda-App) und schickt sie an r-worktime, das sie als Reisezeit bucht (RWT-13, Epic
RWT-12). Läuft alle 30 Minuten und holt jedes Mal die letzten 7 Tage; bekannte Fahrten ändern
sich dabei nicht.

## Was die API liefert

`/v1/trip-statistics/{vin}/single-trips` gibt Fahrten je Tag zurück:

- **immer:** `id`, `endTime` (HH:MM, Ortszeit Berlin), `travelTimeInMin`, `mileageInKm`
- **neuere Fahrzeuge zusätzlich:** `startTime` und `waypoints` mit UTC-Zeiten, Koordinaten und
  Adressen

Fehlt der Beginn, rechnet `mapping.py` ihn aus Ende minus Fahrzeit. Ohne Koordinaten erkennt
r-worktime eine Dienstreise nur über den Reisetag, nicht über den Ort.

## Betrieb

Im `docker-compose.yml` als Profil `skoda`:

```bash
# .env neben docker-compose.yml
SKODA_EMAIL=…
SKODA_PASSWORD=…
SKODA_SYNC_WORKTIME_TOKEN=rwt_…   # Einstellungen → Erfassung & API

docker compose --profile skoda up -d skoda-sync
docker compose logs -f skoda-sync
```

Einmaliger Lauf zum Ausprobieren: `SYNC_INTERVAL_MINUTES=0`.

Danach in r-worktime die Orte eintragen (`PUT /api/tracking/travel-places`, siehe
[README](../README.md#reise-tracking)), sonst wird jede Fahrt privat gebucht.

## Entwicklung

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt pytest
.venv/bin/python -m pytest
```
