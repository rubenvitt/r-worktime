"""Skoda-Fahrten regelmäßig abholen und an r-worktime schicken (RWT-13).

Umgebung:
  SKODA_EMAIL, SKODA_PASSWORD   Zugang zur MySkoda-App
  WORKTIME_URL                  z. B. http://app:3000 (im docker-compose-Netz)
  WORKTIME_TOKEN                API-Token aus r-worktime (Einstellungen → Erfassung & API)
  SYNC_DAYS=7                   wie viele Tage zurück jedes Mal abgeholt werden
  SYNC_INTERVAL_MINUTES=30      Abstand der Läufe; 0 = nur einmal laufen
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
from datetime import UTC, datetime, timedelta

import aiohttp
from myskoda import MySkoda

from mapping import map_single_trips

log = logging.getLogger("skoda-sync")


def env(name: str, default: str | None = None) -> str:
    value = os.environ.get(name, default)
    if value is None or value == "":
        sys.exit(f"{name} fehlt")
    return value


async def post_trips(session: aiohttp.ClientSession, trips: list[dict]) -> dict:
    url = env("WORKTIME_URL").rstrip("/") + "/api/tracking/trips"
    headers = {"Authorization": f"Bearer {env('WORKTIME_TOKEN')}"}
    async with session.post(url, json={"source": "skoda", "trips": trips}, headers=headers) as response:
        body = await response.json(content_type=None)
        if response.status >= 400 or not body.get("success"):
            raise RuntimeError(f"r-worktime antwortet {response.status}: {body.get('error')}")
        return body["data"]


async def collect(myskoda: MySkoda, days: int) -> list[dict]:
    end = datetime.now(UTC)
    start = end - timedelta(days=days)
    garage = (await myskoda.rest_api.get_garage()).result
    trips: list[dict] = []
    for vehicle in garage.vehicles or []:
        result = await myskoda.rest_api.get_single_trip_statistics(vehicle.vin, start=start, end=end)
        mapped = map_single_trips(json.loads(result.raw or "{}"), vehicle.name or vehicle.title)
        log.info("%s: %d Fahrten", vehicle.name or vehicle.title, len(mapped))
        trips.extend(mapped)
    return trips


async def run_once(myskoda: MySkoda, session: aiohttp.ClientSession, days: int) -> None:
    trips = await collect(myskoda, days)
    if not trips:
        log.info("keine Fahrten")
        return
    result = await post_trips(session, trips)
    log.info("übertragen: %s", result)


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    days = int(env("SYNC_DAYS", "7"))
    interval = int(env("SYNC_INTERVAL_MINUTES", "30"))
    async with aiohttp.ClientSession() as session:
        myskoda = MySkoda(session, mqtt_enabled=False)
        await myskoda.connect(env("SKODA_EMAIL"), env("SKODA_PASSWORD"))
        try:
            while True:
                try:
                    await run_once(myskoda, session, days)
                except Exception:  # Lauf darf scheitern, der nächste versucht es wieder
                    log.exception("Lauf fehlgeschlagen")
                if interval <= 0:
                    break
                await asyncio.sleep(interval * 60)
        finally:
            await myskoda.disconnect()


if __name__ == "__main__":
    asyncio.run(main())
