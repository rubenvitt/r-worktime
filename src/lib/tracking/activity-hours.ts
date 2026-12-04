// Aktivität pro Stunde und Gerät mit den meistgenutzten Apps: Signal „war ich da am
// Gerät?“ für den Abgleich von Plan und Ist. Reine Funktion, testbar.

import { BERLIN_TIME_ZONE } from "@/lib/dates";

const HOUR_MS = 3_600_000;

const hourFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: BERLIN_TIME_ZONE,
  hour: "2-digit",
  hourCycle: "h23",
});

export interface ActivitySpan {
  device: string;
  appName: string;
  startTime: Date;
  endTime: Date;
}

export interface ActivityHour {
  /** Berliner Stunde 0–23 */
  hour: number;
  device: string;
  seconds: number;
  topApps: { appName: string; seconds: number }[];
}

/**
 * Verteilt Aktivitäten im Intervall [from, to) auf volle Stunden. Berlin hat nur
 * ganzstündige Offsets, deshalb fallen UTC- und Berliner Stundengrenzen zusammen.
 */
export function activityHours(
  spans: ActivitySpan[],
  from: Date,
  to: Date,
  topN = 3,
): ActivityHour[] {
  // Schlüssel: Stundenbeginn (ms) + Gerät
  const buckets = new Map<
    string,
    { hourStart: number; device: string; apps: Map<string, number> }
  >();

  for (const span of spans) {
    let cursor = Math.max(span.startTime.getTime(), from.getTime());
    const end = Math.min(span.endTime.getTime(), to.getTime());
    while (cursor < end) {
      const hourStart = Math.floor(cursor / HOUR_MS) * HOUR_MS;
      const sliceEnd = Math.min(end, hourStart + HOUR_MS);
      const key = `${hourStart}|${span.device}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { hourStart, device: span.device, apps: new Map() };
        buckets.set(key, bucket);
      }
      bucket.apps.set(
        span.appName,
        (bucket.apps.get(span.appName) ?? 0) + (sliceEnd - cursor) / 1000,
      );
      cursor = sliceEnd;
    }
  }

  return [...buckets.values()]
    .sort(
      (a, b) => a.hourStart - b.hourStart || a.device.localeCompare(b.device),
    )
    .map((bucket) => {
      const apps = [...bucket.apps.entries()]
        .map(([appName, seconds]) => ({
          appName,
          seconds: Math.round(seconds),
        }))
        .sort((a, b) => b.seconds - a.seconds);
      return {
        hour: Number(hourFormatter.format(new Date(bucket.hourStart))),
        device: bucket.device,
        seconds: apps.reduce((sum, app) => sum + app.seconds, 0),
        topApps: apps.slice(0, topN),
      };
    });
}
