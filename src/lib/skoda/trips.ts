// Skoda-Fahrten (single-trips) in das Fahrten-Format des Reise-Trackings übersetzen.
// Die API liefert je nach Fahrzeug unterschiedlich viel:
// - ältere Fahrzeuge: nur endTime (HH:MM, Ortszeit Berlin) und travelTimeInMin
// - neuere: zusätzlich startTime und waypoints mit UTC-Zeiten und Koordinaten

import { berlinWallClock } from "@/lib/absence-range";
import { isDateKey } from "@/lib/dates";
import type { TripInput } from "@/services/trip.service";

interface Waypoint {
  coordinates?: { latitude?: unknown; longitude?: unknown } | null;
  locationName?: unknown;
  formattedAddress?: unknown;
  arrivalTime?: unknown;
  departureTime?: unknown;
  distanceToNextWaypointInKm?: unknown;
}

interface RawTrip {
  id?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  travelTimeInMin?: unknown;
  mileageInKm?: unknown;
  startLocationName?: unknown;
  endLocationName?: unknown;
  waypoints?: unknown;
}

function instant(value: unknown): Date | null {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function localTime(day: string, value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const match = value.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  return berlinWallClock(day, Number(match[1]), Number(match[2]));
}

function coords(
  waypoint: Waypoint | undefined,
): [number | null, number | null] {
  const lat = waypoint?.coordinates?.latitude;
  const lon = waypoint?.coordinates?.longitude;
  return typeof lat === "number" && typeof lon === "number"
    ? [lat, lon]
    : [null, null];
}

function name(
  waypoint: Waypoint | undefined,
  fallback: unknown,
): string | null {
  for (const value of [
    fallback,
    waypoint?.locationName,
    waypoint?.formattedAddress,
  ]) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function times(
  day: string,
  trip: RawTrip,
  waypoints: Waypoint[],
): [Date, Date] | null {
  const fromWaypoints = waypoints
    .map((waypoint) => instant(waypoint.departureTime))
    .find(Boolean);
  const toWaypoints = [...waypoints]
    .reverse()
    .map((waypoint) => instant(waypoint.arrivalTime))
    .find(Boolean);
  if (fromWaypoints && toWaypoints && toWaypoints > fromWaypoints) {
    return [fromWaypoints, toWaypoints];
  }

  const end = localTime(day, trip.endTime);
  if (!end) return null;
  let start = localTime(day, trip.startTime);
  if (!start && typeof trip.travelTimeInMin === "number") {
    if (trip.travelTimeInMin <= 0) return null;
    start = new Date(end.getTime() - trip.travelTimeInMin * 60_000);
  }
  if (!start) return null;
  // Fahrt über Mitternacht: Beginn am Vortag
  if (start >= end) start = new Date(start.getTime() - 24 * 3_600_000);
  return [start, end];
}

/**
 * Ab so langem Halt an einem Wegpunkt wird die Fahrt dort geteilt. Skoda fasst Fahrten
 * mit Pause (Einkauf, Termin) oft zu einer zusammen; sonst würde die Pause als
 * Reisezeit gebucht.
 */
export const SKODA_SPLIT_STOP_MIN = 10;

/** Abschnitte [von, bis] (Wegpunkt-Indizes) zwischen Halten ab SKODA_SPLIT_STOP_MIN. */
export function legsAtStops(waypoints: Waypoint[]): [number, number][] {
  const legs: [number, number][] = [];
  let from = 0;
  for (let i = 1; i < waypoints.length - 1; i++) {
    const arrival = instant(waypoints[i].arrivalTime);
    const departure = instant(waypoints[i].departureTime);
    if (
      arrival &&
      departure &&
      departure.getTime() - arrival.getTime() >= SKODA_SPLIT_STOP_MIN * 60_000
    ) {
      legs.push([from, i]);
      from = i;
    }
  }
  legs.push([from, waypoints.length - 1]);
  return legs;
}

function legDistance(waypoints: Waypoint[], from: number, to: number) {
  let sum = 0;
  for (let i = from; i < to; i++) {
    const km = waypoints[i].distanceToNextWaypointInKm;
    if (typeof km !== "number") return null;
    sum += km;
  }
  return sum;
}

/** Fahrt mit Halten: je Abschnitt eine eigene Fahrt; null, wenn nicht teilbar. */
function splitTrip(
  trip: RawTrip,
  waypoints: Waypoint[],
  vehicle: string | null,
): TripInput[] | null {
  if (waypoints.length < 3) return null;
  const legs = legsAtStops(waypoints);
  if (legs.length < 2) return null;
  const result: TripInput[] = [];
  for (const [index, [from, to]] of legs.entries()) {
    const start = instant(waypoints[from].departureTime);
    const end = instant(waypoints[to].arrivalTime);
    if (!start || !end || end <= start) return null;
    const [startLat, startLon] = coords(waypoints[from]);
    const [endLat, endLon] = coords(waypoints[to]);
    result.push({
      externalId: `${String(trip.id)}:${index + 1}`,
      vehicle,
      mode: "car",
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      distanceKm: legDistance(waypoints, from, to),
      startName: name(
        waypoints[from],
        index === 0 ? trip.startLocationName : null,
      ),
      endName: name(
        waypoints[to],
        index === legs.length - 1 ? trip.endLocationName : null,
      ),
      startLat,
      startLon,
      endLat,
      endLon,
    });
  }
  return result;
}

export function mapSkodaTrip(
  day: string,
  trip: RawTrip,
  vehicle: string | null,
): TripInput[] {
  if (
    (typeof trip.id !== "string" && typeof trip.id !== "number") ||
    trip.id === ""
  ) {
    return [];
  }
  const waypoints = Array.isArray(trip.waypoints)
    ? (trip.waypoints.filter(
        (waypoint) => waypoint && typeof waypoint === "object",
      ) as Waypoint[])
    : [];
  const legs = splitTrip(trip, waypoints, vehicle);
  if (legs) return legs;
  const span = times(day, trip, waypoints);
  if (!span) return [];
  const first = waypoints[0];
  const last = waypoints[waypoints.length - 1];
  const [startLat, startLon] = coords(first);
  const [endLat, endLon] = coords(last);
  return [
    {
      externalId: String(trip.id),
      vehicle,
      mode: "car",
      startTime: span[0].toISOString(),
      endTime: span[1].toISOString(),
      distanceKm:
        typeof trip.mileageInKm === "number" ? trip.mileageInKm : null,
      startName: name(first, trip.startLocationName),
      endName: name(last, trip.endLocationName),
      startLat,
      startLon,
      endLat,
      endLon,
    },
  ];
}

/** Alle Fahrten aus der Antwort von /v1/trip-statistics/{vin}/single-trips. */
export function mapSkodaTrips(
  raw: unknown,
  vehicle: string | null,
): TripInput[] {
  const days = (raw as { dailyTrips?: unknown })?.dailyTrips;
  if (!Array.isArray(days)) return [];
  const trips: TripInput[] = [];
  for (const daily of days) {
    const day = (daily as { date?: unknown })?.date;
    const list = (daily as { trips?: unknown })?.trips;
    if (typeof day !== "string" || !isDateKey(day) || !Array.isArray(list)) {
      continue;
    }
    for (const trip of list) {
      trips.push(...mapSkodaTrip(day, trip as RawTrip, vehicle));
    }
  }
  return trips;
}

/**
 * Skoda vergibt bei jedem Abruf eine neue Trip-ID und meldet eine Fahrt schon, während
 * sie noch läuft (Ende und Strecke wachsen). Dieselbe Fahrt erkennt man deshalb am
 * Fahrzeug und am Beginn, nicht an der ID.
 */
export const SKODA_SAME_START_MS = 2 * 60_000;

/** Fasst Skoda-Fahrten mit gleichem Fahrzeug und Beginn zu Gruppen zusammen. */
export function groupSameSkodaTrips<
  T extends { vehicle: string | null; startTime: Date },
>(rows: T[]): T[][] {
  const sorted = [...rows].sort(
    (a, b) =>
      (a.vehicle ?? "").localeCompare(b.vehicle ?? "") ||
      a.startTime.getTime() - b.startTime.getTime(),
  );
  const groups: T[][] = [];
  for (const row of sorted) {
    const group = groups[groups.length - 1];
    const first = group?.[0];
    if (
      first &&
      first.vehicle === row.vehicle &&
      row.startTime.getTime() - first.startTime.getTime() <= SKODA_SAME_START_MS
    ) {
      group.push(row);
    } else {
      groups.push([row]);
    }
  }
  return groups;
}

/** Innerhalb eines Abrufs: je Fahrzeug und Beginn nur die Fassung mit dem spätesten Ende. */
export function dedupeByStart(trips: TripInput[]): TripInput[] {
  const rows = trips.map((trip) => ({
    trip,
    vehicle: trip.vehicle ?? null,
    startTime: new Date(trip.startTime),
  }));
  return groupSameSkodaTrips(rows).map(
    (group) =>
      group.reduce((best, row) =>
        new Date(row.trip.endTime) > new Date(best.trip.endTime) ? row : best,
      ).trip,
  );
}
