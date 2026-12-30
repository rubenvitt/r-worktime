// Bildschirm-Aktivität vom lokalen Agenten: annehmen, durchsuchen, pro Stunde verdichten.

import { z } from "zod";
import { berlinWallClock } from "@/lib/absence-range";
import { shiftDateKey } from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import {
  type ActivityBlock,
  activityBlocks,
  type HistoryEntry,
  matchRule,
  suggestFromHistory,
  unrecordedByDay,
} from "@/lib/tracking/activity-blocks";
import { activityHours } from "@/lib/tracking/activity-hours";
import { listRules } from "@/services/capture-rule.service";
import { journalBetween } from "@/services/journal.service";
import { areaNameResolver } from "@/services/life-area.service";
import { listEntries, TrackingError } from "@/services/tracking.service";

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

/** Einträge der letzten 30 Tage bis day, neueste zuerst, ohne Dubletten und Abwesenheiten. */
export async function recentEntries(
  userId: string,
  day: string,
): Promise<HistoryEntry[]> {
  const entries = await listEntries(userId, shiftDateKey(day, -30), day);
  const seen = new Set<string>();
  const result: HistoryEntry[] = [];
  for (const entry of entries.reverse()) {
    if (entry.type !== null && entry.type !== "WORK") continue;
    if (!entry.title && !entry.projectPath) continue;
    const key = `${entry.title}|${entry.projectPath}|${entry.notes}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      title: entry.title,
      notes: entry.notes,
      projectPath: entry.projectPath,
    });
  }
  return result;
}

/** Aktivität (alle Geräte) zwischen start und end, auf das Intervall gekürzt. */
export async function activitySpans(userId: string, start: Date, end: Date) {
  const rows = await prisma.activity.findMany({
    where: { userId, startTime: { lt: end }, endTime: { gt: start } },
    select: {
      startTime: true,
      endTime: true,
      appName: true,
      title: true,
      path: true,
    },
    // ohne Limit: Aufrufer begrenzen das Intervall auf höchstens einen Tag
    orderBy: { startTime: "asc" },
  });
  return rows.map((row) => ({
    start: row.startTime < start ? start : row.startTime,
    end: row.endTime > end ? end : row.endTime,
    appName: row.appName,
    title: row.title,
    path: row.path,
  }));
}

/** Aktivitätsblöcke eines Tages ohne Eintrag, jeweils mit Vorschlag aus dem Verlauf. */
export async function activityBlocksOfDay(
  userId: string,
  day: string,
): Promise<ActivityBlock[]> {
  const { start, end } = dayRange(day, day);
  const [spans, entries, history, journal, areaOf, rules] = await Promise.all([
    activitySpans(userId, start, end),
    // Vortag dazu: Einträge über Mitternacht gehören zu ihrem Starttag
    listEntries(userId, shiftDateKey(day, -1), day),
    recentEntries(userId, day),
    journalBetween(userId, start, end),
    areaNameResolver(userId),
    listRules(userId),
  ]);
  // Abwesenheiten sind Eigenschaft des Tags (RWT-24), sie decken keine Aktivität
  const covered = entries
    .filter((entry) => !entry.allDay)
    .map((entry) => ({
      start: new Date(entry.start),
      end: new Date(entry.end),
    }));
  return activityBlocks(spans, covered).map((block) => {
    const fromHistory = suggestFromHistory(block, history);
    const rule = matchRule(
      spans,
      {
        start: new Date(block.start),
        end: new Date(block.end),
      },
      rules,
    );
    // Regel bestimmt das Projekt; Titel und Notiz nur, wenn der Verlauf dasselbe Projekt meint
    const suggestion = rule
      ? fromHistory?.projectPath === rule.projectPath
        ? fromHistory
        : { title: null, notes: null, projectPath: rule.projectPath }
      : fromHistory;
    return {
      ...block,
      suggestion: suggestion
        ? {
            ...suggestion,
            area: areaOf(suggestion.projectPath),
            rule: rule?.key ?? null,
          }
        : null,
      journal: journal
        .filter(
          (item) =>
            item.start < new Date(block.end) &&
            item.end > new Date(block.start),
        )
        .map((item) => ({
          ...item,
          start: item.start.toISOString(),
          end: item.end.toISOString(),
        })),
    };
  });
}

/** Minuten Aktivität ohne Eintrag je Tag von from bis to (beide inklusive). */
export async function unrecordedMinutes(
  userId: string,
  from: string,
  to: string,
): Promise<Record<string, number>> {
  const { start, end } = dayRange(from, to);
  const [spans, entries] = await Promise.all([
    prisma.activity.findMany({
      where: { userId, startTime: { lt: end }, endTime: { gt: start } },
      select: { startTime: true, endTime: true },
    }),
    // Vortag dazu: Einträge über Mitternacht gehören zu ihrem Starttag
    listEntries(userId, shiftDateKey(from, -1), to),
  ]);
  const days = [];
  for (let key = from; key <= to; key = shiftDateKey(key, 1)) {
    days.push({ key, ...dayRange(key, key) });
  }
  return unrecordedByDay(
    spans.map((row) => ({ start: row.startTime, end: row.endTime })),
    entries
      .filter((entry) => !entry.allDay)
      .map((entry) => ({
        start: new Date(entry.start),
        end: new Date(entry.end),
      })),
    days,
  );
}
