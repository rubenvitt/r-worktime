// Reise-Tracking (RWT-14): Rohdaten der iPhone-App annehmen und ausliefern.
// Punkte (Standort, Besuche) und Bewegungsarten aus Core Motion. Gleiche Zeitstempel
// eines Geräts überschreiben nichts: ein wiederholter Upload ist folgenlos.

import { z } from "zod";
import { berlinWallClock } from "@/lib/absence-range";
import { shiftDateKey } from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { TrackingError } from "@/lib/tracking/errors";

export const MAX_POINTS = 5000;
export const MAX_ACTIVITIES = 2000;
const MAX_LIST_POINTS = 50_000;

const timestamp = z.iso.datetime({ offset: true });
/** Core Location meldet unbekannte Werte negativ; die landen als null. */
const nonNegative = z
  .number()
  .nullish()
  .transform((value) => (value == null || value < 0 ? null : value));

export const pointSchema = z.object({
  time: timestamp,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyM: nonNegative,
  speedMps: nonNegative,
  courseDeg: nonNegative,
  altitudeM: z
    .number()
    .nullish()
    .transform((value) => value ?? null),
  kind: z
    .enum(["location", "visit_arrival", "visit_departure"])
    .default("location"),
});

export const activitySchema = z.object({
  startTime: timestamp,
  activity: z.enum([
    "stationary",
    "walking",
    "running",
    "cycling",
    "automotive",
    "unknown",
  ]),
  confidence: z.number().int().min(0).max(2),
});

export const movementBatchSchema = z.object({
  device: z.string().trim().min(1).max(100),
  points: z.array(pointSchema).max(MAX_POINTS).default([]),
  activities: z.array(activitySchema).max(MAX_ACTIVITIES).default([]),
});

export const movementQuerySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
});

export type MovementBatch = z.infer<typeof movementBatchSchema>;

export async function ingestMovement(userId: string, batch: MovementBatch) {
  const [points, activities] = await prisma.$transaction([
    prisma.locationPoint.createMany({
      data: batch.points.map((point) => ({
        ...point,
        userId,
        device: batch.device,
        time: new Date(point.time),
      })),
      skipDuplicates: true,
    }),
    prisma.motionActivity.createMany({
      data: batch.activities.map((activity) => ({
        ...activity,
        userId,
        device: batch.device,
        startTime: new Date(activity.startTime),
      })),
      skipDuplicates: true,
    }),
  ]);
  return {
    receivedPoints: batch.points.length,
    storedPoints: points.count,
    receivedActivities: batch.activities.length,
    storedActivities: activities.count,
  };
}

/** Punkte und Bewegungsarten zwischen zwei Berlin-Tagen (beide inklusive). */
export async function listMovement(userId: string, from: string, to: string) {
  if (to < from) throw new TrackingError("to liegt vor from", 400);
  const range = {
    gte: berlinWallClock(from, 0),
    lt: berlinWallClock(shiftDateKey(to, 1), 0),
  };
  const [points, activities] = await Promise.all([
    prisma.locationPoint.findMany({
      where: { userId, time: range },
      orderBy: { time: "asc" },
      take: MAX_LIST_POINTS,
      omit: { userId: true, createdAt: true },
    }),
    prisma.motionActivity.findMany({
      where: { userId, startTime: range },
      orderBy: { startTime: "asc" },
      omit: { userId: true, createdAt: true },
    }),
  ]);
  return { points, activities, truncated: points.length === MAX_LIST_POINTS };
}

/** Je Gerät: letzter Punkt und Zahl der Punkte der letzten 24 Stunden. */
export async function movementDevices(userId: string, now = new Date()) {
  const since = new Date(now.getTime() - 86_400_000);
  const [last, recent] = await Promise.all([
    prisma.locationPoint.groupBy({
      by: ["device"],
      where: { userId },
      _max: { time: true },
    }),
    prisma.locationPoint.groupBy({
      by: ["device"],
      where: { userId, time: { gte: since } },
      _count: { _all: true },
    }),
  ]);
  const counts = new Map(recent.map((row) => [row.device, row._count._all]));
  return last
    .map((row) => ({
      device: row.device,
      lastPointAt: row._max.time?.toISOString() ?? null,
      pointsLast24h: counts.get(row.device) ?? 0,
    }))
    .sort((a, b) => (b.lastPointAt ?? "").localeCompare(a.lastPointAt ?? ""));
}
