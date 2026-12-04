// Bildschirm-Aktivität vom lokalen Agenten: annehmen, durchsuchen, pro Stunde verdichten.

import { z } from "zod";
import { berlinWallClock } from "@/lib/absence-range";
import { shiftDateKey } from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { activityHours } from "@/lib/tracking/activity-hours";
import { TrackingError } from "@/services/tracking.service";

const MAX_ACTIVITY_MS = 24 * 3_600_000;
export const MAX_BATCH = 5000;
const MAX_LIST = 5000;

// Lange Titel und URLs werden gekürzt statt abgelehnt, damit ein Ausreißer
// keinen ganzen Stapel des Agenten scheitern lässt
const optional = (max: number) =>
  z
    .string()
    .nullish()
    .transform((value) => value?.trim().slice(0, max) || null);

export const activitySchema = z.object({
  device: z.string().trim().min(1).max(200),
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
  bundleId: optional(300),
  appName: z
    .string()
    .trim()
    .min(1)
    .transform((value) => value.slice(0, 300)),
  title: optional(2000),
  path: optional(4000),
});

export const activityBatchSchema = z.object({
  activities: z.array(activitySchema).max(MAX_BATCH),
});

export const activityQuerySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  /** Mehrere Begriffe mit | getrennt, Groß-/Kleinschreibung egal (App, Titel, Pfad) */
  search: z.string().max(500).optional(),
  device: z.string().max(200).optional(),
});

/** Beginn des Berliner Tages from bis Ende des Tages to. */
function dayRange(from: string, to: string) {
  return {
    start: berlinWallClock(from, 0),
    end: berlinWallClock(shiftDateKey(to, 1), 0),
  };
}

/** Nimmt einen Stapel an; schon bekannte (Gerät + Beginn) werden übersprungen. */
export async function ingestActivities(
  userId: string,
  activities: z.infer<typeof activitySchema>[],
) {
  const rows = activities.map((activity, index) => {
    const startTime = new Date(activity.start);
    const endTime = new Date(activity.end);
    const span = endTime.getTime() - startTime.getTime();
    if (span <= 0 || span > MAX_ACTIVITY_MS) {
      throw new TrackingError(
        `activities.${index}: Ende muss nach dem Beginn und höchstens 24 Stunden danach liegen`,
        400,
      );
    }
    return {
      userId,
      device: activity.device,
      startTime,
      endTime,
      bundleId: activity.bundleId,
      appName: activity.appName,
      title: activity.title,
      path: activity.path,
    };
  });
  const { count } = await prisma.activity.createMany({
    data: rows,
    skipDuplicates: true,
  });
  return { received: rows.length, stored: count };
}

export async function listActivities(
  userId: string,
  query: z.infer<typeof activityQuerySchema>,
) {
  const { start, end } = dayRange(query.from, query.to);
  const terms = (query.search ?? "")
    .split("|")
    .map((term) => term.trim())
    .filter(Boolean);
  const rows = await prisma.activity.findMany({
    where: {
      userId,
      startTime: { lt: end },
      endTime: { gt: start },
      ...(query.device && { device: query.device }),
      ...(terms.length > 0 && {
        OR: terms.flatMap((term) =>
          (["appName", "bundleId", "title", "path"] as const).map((field) => ({
            [field]: { contains: term, mode: "insensitive" as const },
          })),
        ),
      }),
    },
    orderBy: { startTime: "asc" },
    take: MAX_LIST + 1,
  });
  return {
    truncated: rows.length > MAX_LIST,
    activities: rows.slice(0, MAX_LIST).map((row) => ({
      device: row.device,
      start: row.startTime.toISOString(),
      end: row.endTime.toISOString(),
      seconds: Math.round(
        (row.endTime.getTime() - row.startTime.getTime()) / 1000,
      ),
      appName: row.appName,
      bundleId: row.bundleId,
      title: row.title,
      path: row.path,
    })),
  };
}

export async function hoursOfDay(userId: string, day: string) {
  const { start, end } = dayRange(day, day);
  const rows = await prisma.activity.findMany({
    where: { userId, startTime: { lt: end }, endTime: { gt: start } },
    select: { device: true, appName: true, startTime: true, endTime: true },
  });
  return activityHours(rows, start, end);
}
