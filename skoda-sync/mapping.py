"""Skoda-Fahrten (myskoda, single-trips) in das Fahrten-Format von r-worktime übersetzen.

Bewusst ohne Abhängigkeit von myskoda, damit es mit reinen JSON-Daten testbar ist.

Die API liefert je nach Fahrzeug unterschiedlich viel:
- ältere Fahrzeuge: nur ``endTime`` (HH:MM, Ortszeit) und ``travelTimeInMin``
- neuere: zusätzlich ``startTime`` und ``waypoints`` mit UTC-Zeiten und Koordinaten
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

BERLIN = ZoneInfo("Europe/Berlin")


def _parse_utc(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=ZoneInfo("UTC"))


def _local(day: date, hhmm: Any) -> datetime | None:
    if not isinstance(hhmm, str):
        return None
    try:
        clock = time.fromisoformat(hhmm)
    except ValueError:
        return None
    return datetime.combine(day, clock, tzinfo=BERLIN)


def _coords(waypoint: dict[str, Any] | None) -> tuple[float | None, float | None]:
    coordinates = (waypoint or {}).get("coordinates") or {}
    lat, lon = coordinates.get("latitude"), coordinates.get("longitude")
    if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
        return float(lat), float(lon)
    return None, None


def _name(waypoint: dict[str, Any] | None, fallback: Any) -> str | None:
    waypoint = waypoint or {}
    for value in (fallback, waypoint.get("locationName"), waypoint.get("formattedAddress")):
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _times(day: date, trip: dict[str, Any], waypoints: list[dict[str, Any]]):
    start = next(
        (t for t in (_parse_utc(w.get("departureTime")) for w in waypoints) if t), None
    )
    end = next(
        (t for t in (_parse_utc(w.get("arrivalTime")) for w in reversed(waypoints)) if t),
        None,
    )
    if start and end and end > start:
        return start, end

    end = _local(day, trip.get("endTime"))
    start = _local(day, trip.get("startTime"))
    minutes = trip.get("travelTimeInMin")
    if end is None:
        return None
    if start is None and isinstance(minutes, (int, float)) and minutes > 0:
        start = end - timedelta(minutes=minutes)
    if start is None:
        return None
    if start >= end:
        # Fahrt über Mitternacht: Beginn am Vortag
        start -= timedelta(days=1)
    return start, end


def map_trip(day: str, trip: dict[str, Any], vehicle: str | None) -> dict[str, Any] | None:
    """Eine Fahrt eines Tages; ``None``, wenn Zeiten fehlen."""
    trip_id = trip.get("id")
    if trip_id in (None, ""):
        return None
    waypoints = [w for w in trip.get("waypoints") or [] if isinstance(w, dict)]
    times = _times(date.fromisoformat(day), trip, waypoints)
    if times is None:
        return None
    start, end = times
    first = waypoints[0] if waypoints else None
    last = waypoints[-1] if waypoints else None
    start_lat, start_lon = _coords(first)
    end_lat, end_lon = _coords(last)
    distance = trip.get("mileageInKm")
    return {
        "externalId": str(trip_id),
        "vehicle": vehicle,
        "mode": "car",
        "startTime": start.isoformat(),
        "endTime": end.isoformat(),
        "distanceKm": float(distance) if isinstance(distance, (int, float)) else None,
        "startName": _name(first, trip.get("startLocationName")),
        "endName": _name(last, trip.get("endLocationName")),
        "startLat": start_lat,
        "startLon": start_lon,
        "endLat": end_lat,
        "endLon": end_lon,
    }


def map_single_trips(raw: dict[str, Any], vehicle: str | None) -> list[dict[str, Any]]:
    """Alle Fahrten aus der Antwort von ``/v1/trip-statistics/{vin}/single-trips``."""
    trips: list[dict[str, Any]] = []
    for daily in raw.get("dailyTrips") or []:
        day = daily.get("date")
        if not isinstance(day, str):
            continue
        for trip in daily.get("trips") or []:
            mapped = map_trip(day, trip, vehicle)
            if mapped:
                trips.append(mapped)
    return trips
