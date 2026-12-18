// Reise-Tracking (RWT-12): Regeln, wie aus einer erkannten Fahrt ein Zeiteintrag wird.
// Reine Funktionen, damit sie ohne Datenbank testbar sind.

export type TripPurpose = "work" | "personal" | "ignore";
export type TripMode = "car" | "train" | "flight" | "unclear";

export interface Place {
  name: string;
  kind: "home" | "work";
  latitude: number;
  longitude: number;
  radiusM: number;
}

export interface TripFacts {
  mode: TripMode;
  startTime: Date;
  endTime: Date;
  startName: string | null;
  endName: string | null;
  startLat: number | null;
  startLon: number | null;
  endLat: number | null;
  endLon: number | null;
}

/** Fahrten unter dieser Dauer werden nicht gebucht (wie Schnipsel unter 5 min). */
export const MIN_TRIP_MINUTES = 5;
/** Zeiten werden auf dieses Raster gerundet. */
export const ROUND_MINUTES = 5;
/** Überdeckt ein vorhandener Eintrag mindestens diesen Anteil der Fahrt, wird nicht gebucht. */
export const OVERLAP_SHARE = 0.5;

const EARTH_RADIUS_M = 6_371_000;

export function distanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a));
}

/** Nächster bekannter Ort, in dessen Radius der Punkt liegt. */
export function placeAt(
  places: Place[],
  lat: number | null,
  lon: number | null,
): Place | null {
  if (lat == null || lon == null) return null;
  let best: { place: Place; distance: number } | null = null;
  for (const place of places) {
    const distance = distanceMeters(lat, lon, place.latitude, place.longitude);
    if (distance <= place.radiusM && (!best || distance < best.distance)) {
      best = { place, distance };
    }
  }
  return best?.place ?? null;
}

export interface Classification {
  purpose: TripPurpose;
  title: string;
}

const MODE_NOUN: Record<TripMode, string> = {
  car: "Fahrt",
  train: "Zugfahrt",
  flight: "Flug",
  unclear: "Reise",
};

/** Ortsname ohne Straße und Postleitzahl, z. B. "76646 Bruchsal" → "Bruchsal". */
export function shortPlaceName(name: string | null): string | null {
  if (!name) return null;
  const parts = name
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const city = parts.length > 1 ? parts[parts.length - 1] : parts[0];
  if (!city) return null;
  return city.replace(/^\d{4,5}\s+/, "").replace(/\s*\(.*\)$/, "") || null;
}

/**
 * Dienstreise, wenn Start oder Ziel an einem Arbeitsort liegt oder der Tag als
 * Reisetag markiert ist; sonst privat. Titel wie "Fahrt nach Bruchsal (SEW)" und
 * "Rückfahrt von Bruchsal (SEW)", ohne Anführungszeichen.
 */
export function classifyTrip(
  trip: TripFacts,
  places: Place[],
  isTravelDay: boolean,
): Classification {
  const from = placeAt(places, trip.startLat, trip.startLon);
  const to = placeAt(places, trip.endLat, trip.endLon);
  const noun = MODE_NOUN[trip.mode];

  if (to?.kind === "work") {
    return { purpose: "work", title: `${noun} nach ${to.name}` };
  }
  if (from?.kind === "work") {
    return {
      purpose: "work",
      title:
        to?.kind === "home"
          ? `Rück${noun.toLowerCase()} von ${from.name}`
          : `${noun} von ${from.name}`,
    };
  }

  const target = to?.name ?? shortPlaceName(trip.endName);
  const origin = from?.name ?? shortPlaceName(trip.startName);
  let title: string;
  if (to?.kind === "home" && origin)
    title = `Rück${noun.toLowerCase()} von ${origin}`;
  else if (target && to?.kind !== "home") title = `${noun} nach ${target}`;
  else if (to?.kind === "home") title = `${noun} nach Hause`;
  else title = noun;

  return { purpose: isTravelDay ? "work" : "personal", title };
}

/** Beginn abrunden, Ende aufrunden aufs Raster; mindestens ein Rasterschritt. */
export function roundOutward(
  start: Date,
  end: Date,
  step = ROUND_MINUTES,
): { start: Date; end: Date } {
  const ms = step * 60_000;
  const roundedStart = Math.floor(start.getTime() / ms) * ms;
  let roundedEnd = Math.ceil(end.getTime() / ms) * ms;
  if (roundedEnd <= roundedStart) roundedEnd = roundedStart + ms;
  return { start: new Date(roundedStart), end: new Date(roundedEnd) };
}

export function overlapMs(
  a: { start: Date; end: Date },
  b: { start: Date; end: Date },
): number {
  return Math.max(
    0,
    Math.min(a.end.getTime(), b.end.getTime()) -
      Math.max(a.start.getTime(), b.start.getTime()),
  );
}

/** Ist die Fahrt schon von vorhandenen Einträgen (z. B. von Hand nachgetragen) gedeckt? */
export function isCovered(
  trip: { start: Date; end: Date },
  entries: { start: Date; end: Date }[],
): boolean {
  const length = trip.end.getTime() - trip.start.getTime();
  if (length <= 0) return false;
  const covered = entries.reduce(
    (sum, entry) => sum + overlapMs(trip, entry),
    0,
  );
  return covered / length >= OVERLAP_SHARE;
}

export function tripMinutes(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 60_000);
}

/** Notiz am Eintrag: Strecke und Fahrzeug als Beleg. */
export function tripNotes(trip: {
  distanceKm: number | null;
  vehicle: string | null;
  startName: string | null;
  endName: string | null;
}): string | null {
  const parts: string[] = [];
  if (trip.distanceKm != null) parts.push(`${trip.distanceKm} km`);
  const from = shortPlaceName(trip.startName);
  const to = shortPlaceName(trip.endName);
  if (from && to && from !== to) parts.push(`${from}–${to}`);
  if (trip.vehicle) parts.push(trip.vehicle);
  return parts.length > 0 ? `Automatisch erkannt: ${parts.join(", ")}` : null;
}
