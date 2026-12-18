// Reise-Tracking (RWT-15): aus den Punkten der iPhone-App Reisen erkennen und buchen.
// Läuft im Scheduler alle 30 Minuten über die letzten 3 Tage. Fahrten im eigenen Auto
// kommen von Skoda; Handy-Abschnitte, die Skoda deckt, werden nicht gebucht. Erkannte
// Abschnitte, die es bei einem späteren Lauf nicht mehr gibt (etwa weil Skoda-Daten
// nachkamen), werden wieder entfernt, außer sie wurden von Hand korrigiert.

import { prisma } from "@/lib/prisma";
import { airportNear, stationNear } from "@/lib/travel/osm";
import {
  buildSegments,
  type Segment,
  type SegmentMode,
  segmentMode,
} from "@/lib/travel/segments";
import { overlapMs } from "@/lib/travel/trip-rules";
import {
  deleteTrips,
  ingestTrips,
  type TripInput,
} from "@/services/trip.service";

export const DETECT_DAYS = 3;
export const DETECT_INTERVAL_MINUTES = 30;
/** Abschnitte, die jünger sind, können noch wachsen (Upload kommt verzögert). */
export const SETTLE_MINUTES = 45;
/** Vorlauf, damit ein Abschnitt am Fensteranfang nicht abgeschnitten wird. */
const LEAD_MS = 6 * 3_600_000;

export interface Lookups {
  stationNear: (lat: number, lon: number) => Promise<string | null>;
  airportNear: (lat: number, lon: number) => Promise<string | null>;
}

/** Höchstens so viele Halte je Abschnitt bei Overpass nachschlagen. */
const MAX_STOP_LOOKUPS = 6;

const defaultLookups: Lookups = { stationNear, airportNear };

export interface DetectResult {
  segments: number;
  skippedCar: number;
  created: number;
  updated: number;
  removed: number;
}

function share(
  span: { start: Date; end: Date },
  others: { start: Date; end: Date }[],
) {
  const length = span.end.getTime() - span.start.getTime();
  if (length <= 0) return 0;
  return (
    others.reduce((sum, other) => sum + overlapMs(span, other), 0) / length
  );
}

async function safe(lookup: () => Promise<string | null>) {
  try {
    return await lookup();
  } catch {
    return null;
  }
}

async function describe(
  segment: Segment,
  skodaShare: number,
  lookups: Lookups,
): Promise<{
  mode: SegmentMode;
  startName: string | null;
  endName: string | null;
}> {
  const base = { skodaShare, startStation: null, endStation: null };
  if (segmentMode(segment, base) === "flight") {
    return {
      mode: "flight",
      startName: await safe(() =>
        lookups.airportNear(segment.startPoint.lat, segment.startPoint.lon),
      ),
      endName: await safe(() =>
        lookups.airportNear(segment.endPoint.lat, segment.endPoint.lon),
      ),
    };
  }
  if (segmentMode(segment, base) === "car") {
    return { mode: "car", startName: null, endName: null };
  }
  const startStation = await safe(() =>
    lookups.stationNear(segment.startPoint.lat, segment.startPoint.lon),
  );
  const endStation = startStation
    ? await safe(() =>
        lookups.stationNear(segment.endPoint.lat, segment.endPoint.lon),
      )
    : null;
  let mode = segmentMode(segment, { skodaShare, startStation, endStation });
  if (mode === "unclear" && segment.stops.length > 0) {
    // Halte-Muster: die längsten Halte unterwegs gegen Bahnhöfe prüfen
    const checked = segment.stops.slice(0, MAX_STOP_LOOKUPS);
    let stopsAtStation = 0;
    for (const stop of checked) {
      if (await safe(() => lookups.stationNear(stop.lat, stop.lon))) {
        stopsAtStation++;
      }
    }
    mode = segmentMode(segment, {
      skodaShare,
      startStation,
      endStation,
      stopsChecked: checked.length,
      stopsAtStation,
    });
  }
  return {
    mode,
    startName: mode === "train" ? startStation : null,
    endName: mode === "train" ? endStation : null,
  };
}

/** Erkennt die Reisen eines Nutzers der letzten DETECT_DAYS Tage und bucht sie. */
export async function detectPhoneTrips(
  userId: string,
  now = new Date(),
  lookups: Lookups = defaultLookups,
): Promise<DetectResult> {
  const windowStart = new Date(now.getTime() - DETECT_DAYS * 86_400_000);
  const settled = new Date(now.getTime() - SETTLE_MINUTES * 60_000);
  const loadFrom = new Date(windowStart.getTime() - LEAD_MS);
  const result: DetectResult = {
    segments: 0,
    skippedCar: 0,
    created: 0,
    updated: 0,
    removed: 0,
  };

  const [points, activities, skoda, existing] = await Promise.all([
    prisma.locationPoint.findMany({
      where: { userId, time: { gte: loadFrom, lte: now } },
      orderBy: { time: "asc" },
      select: {
        device: true,
        time: true,
        latitude: true,
        longitude: true,
        accuracyM: true,
        speedMps: true,
        kind: true,
      },
    }),
    prisma.motionActivity.findMany({
      where: { userId, startTime: { gte: loadFrom, lte: now } },
      orderBy: { startTime: "asc" },
      select: {
        device: true,
        startTime: true,
        activity: true,
        confidence: true,
      },
    }),
    prisma.trip.findMany({
      where: {
        userId,
        source: "skoda",
        startTime: { lt: now },
        endTime: { gt: loadFrom },
      },
      select: { startTime: true, endTime: true },
    }),
    prisma.trip.findMany({
      where: {
        userId,
        source: "phone",
        startTime: { gte: windowStart, lt: settled },
      },
      select: {
        id: true,
        externalId: true,
        startTime: true,
        endTime: true,
        purposeBy: true,
      },
    }),
  ]);
  const skodaSpans = skoda.map((trip) => ({
    start: trip.startTime,
    end: trip.endTime,
  }));

  const devices = [...new Set(points.map((point) => point.device))];
  const inputs: TripInput[] = [];
  const keep = new Set<string>();

  for (const device of devices) {
    const segments = buildSegments(
      points.filter((point) => point.device === device),
      activities.filter((activity) => activity.device === device),
      skodaSpans,
    ).filter(
      (segment) => segment.start >= windowStart && segment.end <= settled,
    );

    for (const segment of segments) {
      result.segments++;
      const skodaShare = share(segment, skodaSpans);
      const description = await describe(segment, skodaShare, lookups);
      // Vorhandene Fahrt weiterführen, auch wenn sich Start oder Ende verschoben haben
      const match = existing.find(
        (trip) =>
          share(segment, [{ start: trip.startTime, end: trip.endTime }]) >=
            0.5 ||
          share({ start: trip.startTime, end: trip.endTime }, [segment]) >= 0.5,
      );
      if (description.mode === "car") {
        result.skippedCar++;
        // Von Hand korrigierte Fahrten bleiben trotzdem
        if (match?.purposeBy === "manual") keep.add(match.id);
        continue;
      }
      const externalId =
        match?.externalId ?? `${device}:${segment.start.toISOString()}`;
      if (match) keep.add(match.id);
      inputs.push({
        externalId,
        vehicle: null,
        mode: description.mode,
        startTime: segment.start.toISOString(),
        endTime: segment.end.toISOString(),
        distanceKm: segment.distanceKm,
        startName: description.startName,
        endName: description.endName,
        startLat: segment.startPoint.lat,
        startLon: segment.startPoint.lon,
        endLat: segment.endPoint.lat,
        endLon: segment.endPoint.lon,
      });
    }
  }

  const ingested = await ingestTrips(userId, "phone", inputs);
  result.created = ingested.created;
  result.updated = ingested.updated;

  const stale = existing
    .filter((trip) => !keep.has(trip.id) && trip.purposeBy !== "manual")
    .map((trip) => trip.id);
  result.removed = await deleteTrips(userId, stale);
  return result;
}

const lastRun = new Map<string, number>();
let running = false;

/** Für den Scheduler: alle Nutzer mit frischen Punkten, je höchstens alle 30 min. */
export async function runPhoneDetections(now = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    const since = new Date(now.getTime() - DETECT_DAYS * 86_400_000);
    const users = await prisma.locationPoint.groupBy({
      by: ["userId"],
      where: { time: { gte: since } },
    });
    for (const { userId } of users) {
      const previous = lastRun.get(userId);
      if (
        previous &&
        now.getTime() - previous < DETECT_INTERVAL_MINUTES * 60_000
      ) {
        continue;
      }
      lastRun.set(userId, now.getTime());
      try {
        const result = await detectPhoneTrips(userId, now);
        console.info(
          `[phone-trips] User ${userId}: ${result.segments} Abschnitte, ${result.skippedCar} Skoda, ${result.created} neu, ${result.updated} geändert, ${result.removed} entfernt`,
        );
      } catch (error) {
        console.warn(
          `[phone-trips] User ${userId}: ${error instanceof Error ? error.message : "unbekannter Fehler"}`,
        );
      }
    }
  } finally {
    running = false;
  }
}
