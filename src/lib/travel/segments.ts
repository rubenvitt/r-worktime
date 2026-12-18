// Reise-Tracking (RWT-15): aus Rohpunkten der iPhone-App Abschnitte bilden und das
// Verkehrsmittel bestimmen. Reine Funktionen; Datenbank und OSM-Abfragen liegen im Dienst.
// Alle Schwellen sind Startwerte, an echten Fahrten nachstellen.

import { distanceMeters, overlapMs } from "./trip-rules";

export interface RawPoint {
  time: Date;
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  speedMps: number | null;
  kind: string;
}

export interface RawActivity {
  startTime: Date;
  activity: string;
  confidence: number;
}

export interface Segment {
  start: Date;
  end: Date;
  startPoint: { lat: number; lon: number };
  endPoint: { lat: number; lon: number };
  distanceKm: number;
  /** Höchstes Tempo zwischen zwei Punkten (km/h), auch über GPS-Lücken hinweg */
  maxSpeedKmh: number;
  /** Anteil der Zeit, in der Core Motion „Fahrzeug“ meldete (0–1) */
  automotiveShare: number;
  /** Halte unterwegs (ohne Start und Ende), längste zuerst */
  stops: Stop[];
}

export interface Stop {
  lat: number;
  lon: number;
  start: Date;
  end: Date;
}

/** Ab diesem Tempo gilt man als unterwegs (25 km/h). */
export const MOVING_MPS = 25 / 3.6;
/** Pausen bis zu dieser Länge gehören noch zum Abschnitt (Ampel, Halt im Bahnhof). */
export const MAX_PAUSE_MS = 10 * 60_000;
/** Start/Ende: so weit vor bzw. nach der Bewegung darf der Ruhepunkt liegen. */
const ANCHOR_MS = 30 * 60_000;
/** Ungenauere Punkte fließen nicht in Tempo und Strecke ein. */
const MAX_ACCURACY_M = 1500;
export const MIN_SEGMENT_KM = 2;
export const MIN_SEGMENT_MS = 5 * 60_000;

/** Flug: über 250 km/h zwischen zwei Punkten bei mindestens 100 km Strecke. */
export const FLIGHT_KMH = 250;
export const FLIGHT_MIN_KM = 100;

/** Halt: mindestens 45 s, höchstens MAX_PAUSE_MS, innerhalb von 150 m. */
export const STOP_MIN_MS = 45_000;
const STOP_RADIUS_M = 150;
/** Halte nahe Start oder Ende zählen nicht (Anfahrt, Parkplatz, Bahnsteig). */
const STOP_EDGE_MS = 3 * 60_000;

interface Interval {
  start: number;
  end: number;
}

function usable(point: RawPoint): boolean {
  return point.accuracyM == null || point.accuracyM <= MAX_ACCURACY_M;
}

/** Zeiträume, in denen Core Motion sicher „Fahrzeug“ meldete. */
function automotiveIntervals(activities: RawActivity[], until: number) {
  const sorted = [...activities].sort(
    (a, b) => a.startTime.getTime() - b.startTime.getTime(),
  );
  const result: Interval[] = [];
  sorted.forEach((activity, index) => {
    if (activity.activity !== "automotive" || activity.confidence < 1) return;
    const next = sorted[index + 1]?.startTime.getTime() ?? until;
    result.push({ start: activity.startTime.getTime(), end: next });
  });
  return result;
}

/** Zeiträume zwischen zwei Punkten, in denen man schneller als MOVING_MPS war. */
function movingIntervals(points: RawPoint[]) {
  const result: Interval[] = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    if ((point.speedMps ?? 0) >= MOVING_MPS) {
      const t = point.time.getTime();
      result.push({ start: t, end: t });
    }
    const prev = points[i - 1];
    if (!prev) continue;
    const ms = point.time.getTime() - prev.time.getTime();
    if (ms <= 0) continue;
    const meters = distanceMeters(
      prev.latitude,
      prev.longitude,
      point.latitude,
      point.longitude,
    );
    if (meters / (ms / 1000) >= MOVING_MPS && meters > 500) {
      result.push({ start: prev.time.getTime(), end: point.time.getTime() });
    }
  }
  return result;
}

/** Zieht Zeiträume ab (etwa Skoda-Fahrten) und teilt Intervalle dabei auf. */
function subtract(intervals: Interval[], cuts: Interval[]): Interval[] {
  let result = intervals;
  for (const cut of cuts) {
    result = result.flatMap((interval) => {
      if (cut.end <= interval.start || cut.start >= interval.end) {
        return [interval];
      }
      const pieces: Interval[] = [];
      if (cut.start > interval.start) {
        pieces.push({ start: interval.start, end: cut.start });
      }
      if (cut.end < interval.end) {
        pieces.push({ start: cut.end, end: interval.end });
      }
      return pieces;
    });
  }
  return result;
}

function merge(intervals: Interval[], gap: number): Interval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const result: Interval[] = [];
  for (const interval of sorted) {
    const last = result[result.length - 1];
    if (last && interval.start - last.end <= gap) {
      last.end = Math.max(last.end, interval.end);
    } else {
      result.push({ ...interval });
    }
  }
  return result;
}

/**
 * Halte innerhalb einer Spur: aufeinanderfolgende Punkte, die 45 s bis 10 min lang
 * im Umkreis von 150 m bleiben. Ein Zug hält regelmäßig an Bahnhöfen, ein Auto auf der
 * Autobahn kaum; Ampeln sind meist kürzer als 45 s.
 */
export function findStops(track: RawPoint[]): Stop[] {
  if (track.length < 2) return [];
  const first = track[0].time.getTime();
  const last = track[track.length - 1].time.getTime();
  const stops: Stop[] = [];
  let i = 0;
  while (i < track.length - 1) {
    const anchor = track[i];
    let j = i;
    while (
      j + 1 < track.length &&
      distanceMeters(
        anchor.latitude,
        anchor.longitude,
        track[j + 1].latitude,
        track[j + 1].longitude,
      ) <= STOP_RADIUS_M
    ) {
      j++;
    }
    const start = anchor.time.getTime();
    const end = track[j].time.getTime();
    const ms = end - start;
    if (
      j > i &&
      ms >= STOP_MIN_MS &&
      ms <= MAX_PAUSE_MS &&
      start - first >= STOP_EDGE_MS &&
      last - end >= STOP_EDGE_MS
    ) {
      stops.push({
        lat: anchor.latitude,
        lon: anchor.longitude,
        start: anchor.time,
        end: track[j].time,
      });
    }
    i = j > i ? j : i + 1;
  }
  return stops.sort(
    (a, b) =>
      b.end.getTime() -
      b.start.getTime() -
      (a.end.getTime() - a.start.getTime()),
  );
}

/**
 * Zerlegt Punkte und Bewegungsarten in Abschnitte. Unterwegs ist man, wenn Core Motion
 * „Fahrzeug“ meldet oder das Tempo über 25 km/h liegt; Pausen bis 10 min gehören dazu.
 * Start und Ende sind der letzte Punkt davor bzw. der erste danach (höchstens 30 min
 * entfernt), damit Bahnhof oder Parkplatz dabei sind.
 *
 * `exclude` sind Zeiträume, die schon anders belegt sind (Skoda-Fahrten): Sie teilen
 * Abschnitte, ihre Punkte zählen nicht. So bleibt von „mit dem Auto zum Bahnhof, dann
 * Zug“ nur die Zugfahrt übrig.
 */
export function buildSegments(
  input: RawPoint[],
  activities: RawActivity[],
  exclude: { start: Date; end: Date }[] = [],
): Segment[] {
  const cuts = exclude.map((span) => ({
    start: span.start.getTime(),
    end: span.end.getTime(),
  }));
  const points = input
    .filter(usable)
    .filter(
      (p) =>
        !cuts.some(
          (cut) => p.time.getTime() > cut.start && p.time.getTime() < cut.end,
        ),
    )
    .sort((a, b) => a.time.getTime() - b.time.getTime());
  if (points.length < 2) return [];
  const last = points[points.length - 1].time.getTime();
  const automotive = automotiveIntervals(activities, last);
  const moving = subtract(
    merge([...automotive, ...movingIntervals(points)], MAX_PAUSE_MS),
    cuts,
  );

  const segments: Segment[] = [];
  for (const interval of moving) {
    // Anker nie über eine ausgeschlossene Fahrt hinweg
    const crossesCut = (from: number, to: number) =>
      cuts.some((cut) => cut.start < to && cut.end > from);
    const before = points.filter(
      (p) =>
        p.time.getTime() <= interval.start &&
        interval.start - p.time.getTime() <= ANCHOR_MS &&
        !crossesCut(p.time.getTime(), interval.start),
    );
    const after = points.filter(
      (p) =>
        p.time.getTime() >= interval.end &&
        p.time.getTime() - interval.end <= ANCHOR_MS &&
        !crossesCut(interval.end, p.time.getTime()),
    );
    const inside = points.filter(
      (p) =>
        p.time.getTime() > interval.start && p.time.getTime() < interval.end,
    );
    const track = [
      ...(before.length ? [before[before.length - 1]] : []),
      ...inside,
      ...(after.length ? [after[0]] : []),
    ];
    if (track.length < 2) continue;

    let meters = 0;
    let maxKmh = 0;
    for (let i = 1; i < track.length; i++) {
      const a = track[i - 1];
      const b = track[i];
      const step = distanceMeters(
        a.latitude,
        a.longitude,
        b.latitude,
        b.longitude,
      );
      meters += step;
      const seconds = (b.time.getTime() - a.time.getTime()) / 1000;
      if (seconds > 0 && step > 1000) {
        maxKmh = Math.max(maxKmh, (step / seconds) * 3.6);
      }
      maxKmh = Math.max(maxKmh, (b.speedMps ?? 0) * 3.6);
    }

    const first = track[0];
    const end = track[track.length - 1];
    // Von Punkt zu Punkt: ohne Ruhepunkt beginnt der Abschnitt beim ersten Punkt unterwegs
    const span = { start: first.time, end: end.time };
    const length = span.end.getTime() - span.start.getTime();
    const automotiveMs = automotive.reduce(
      (sum, a) =>
        sum +
        overlapMs(span, { start: new Date(a.start), end: new Date(a.end) }),
      0,
    );

    segments.push({
      ...span,
      startPoint: { lat: first.latitude, lon: first.longitude },
      endPoint: { lat: end.latitude, lon: end.longitude },
      distanceKm: Math.round(meters / 100) / 10,
      maxSpeedKmh: Math.round(maxKmh),
      automotiveShare: length > 0 ? Math.min(1, automotiveMs / length) : 0,
      stops: findStops(track),
    });
  }

  return segments.filter(
    (segment) =>
      segment.distanceKm >= MIN_SEGMENT_KM &&
      segment.end.getTime() - segment.start.getTime() >= MIN_SEGMENT_MS,
  );
}

export type SegmentMode = "flight" | "car" | "train" | "unclear";

export interface ModeHints {
  /** Anteil des Abschnitts, den Skoda-Fahrten decken (0–1) */
  skodaShare: number;
  /** Bahnhof (OSM railway=station/halt) nahe Start bzw. Ende */
  startStation: string | null;
  endStation: string | null;
  /** Geprüfte Halte unterwegs und wie viele davon an einem Bahnhof lagen */
  stopsChecked?: number;
  stopsAtStation?: number;
}

/** Ab diesem Anteil gehört der Abschnitt zur Skoda-Fahrt. */
export const SKODA_SHARE = 0.5;
/** Halte-Muster Zug: mindestens 2 Halte an Bahnhöfen, die Mehrheit der geprüften. */
export const TRAIN_STATION_STOPS = 2;

/**
 * Regeln in fester Reihenfolge: Flug (Tempo), Auto (Skoda deckt den Abschnitt),
 * Zug (Bahnhof an Start und Ende, oder Halte-Muster: mehrere Halte an Bahnhöfen,
 * etwa wenn man am Bahnhof abgeholt wurde), sonst unklar.
 */
export function segmentMode(segment: Segment, hints: ModeHints): SegmentMode {
  if (
    segment.maxSpeedKmh >= FLIGHT_KMH &&
    segment.distanceKm >= FLIGHT_MIN_KM
  ) {
    return "flight";
  }
  if (hints.skodaShare >= SKODA_SHARE) return "car";
  if (hints.startStation && hints.endStation) return "train";
  if (stopPatternIsTrain(hints)) return "train";
  return "unclear";
}

/** Halte-Muster: die meisten Halte unterwegs lagen an Bahnhöfen. */
export function stopPatternIsTrain(hints: ModeHints): boolean {
  const checked = hints.stopsChecked ?? 0;
  const atStation = hints.stopsAtStation ?? 0;
  return atStation >= TRAIN_STATION_STOPS && atStation * 2 > checked;
}
