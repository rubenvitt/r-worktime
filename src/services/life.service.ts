// Lebenszeit: Woche und Bereich über Arbeit und Privates hinweg.

import {
  berlinTodayKey,
  isDateKey,
  isoWeekMonday,
  isoWeekOf,
  shiftDateKey,
} from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { TrackingError } from "@/lib/tracking/errors";
import {
  countsAsLifeTime,
  type GoalWeek,
  goalsOfWeek,
  type LifePatterns,
  type LifeWeek,
  lifePatterns,
  lifeWeek,
  type NeglectedArea,
  NO_AREA,
  neglectedAreas,
  type PhoenixWeek,
  type WeekByArea,
  type WeekTotal,
  weeklyByArea,
  weeklyTotals,
} from "@/lib/tracking/life-stats";
import { areaOfPath } from "@/lib/tracking/project-tree";
import { unrecordedMinutes } from "@/services/activity.service";
import { type LifeAreaInfo, listAreas } from "@/services/life-area.service";
import { listGoals } from "@/services/life-goal.service";
import { getPhoenixWeek } from "@/services/life-phoenix.service";
import { projectAreas } from "@/services/project.service";
import { listEntries } from "@/services/tracking.service";

/** Wochen im Verlauf der Bereichsseite */
export const AREA_WEEKS = 12;
/** Wochen im langen Verlauf der Lebenszeit-Woche (ein Jahr) */
export const TREND_WEEKS = 52;
/** Wochen, über die Muster (Tageszeiten, kurze Blöcke) gerechnet werden */
export const PATTERN_WEEKS = 13;

/** ISO-Woche von `day` als „JJJJ-Www“, wie Zunder sie schreibt. */
export function isoWeekKey(day: string): string {
  const { year, week } = isoWeekOf(day);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

export function mondayOf(key: string): string {
  if (!isDateKey(key)) throw new TrackingError("Ungültiges Datum", 400);
  const { year, week } = isoWeekOf(key);
  return isoWeekMonday(year, week);
}

async function areaResolver(userId: string) {
  const areas = await projectAreas(prisma, userId);
  return (path: string | null) => areaOfPath(path, areas);
}

export interface LifeWeekView extends LifeWeek {
  /** Alle Bereiche, auch archivierte: alte Zeit soll ihren Namen behalten */
  areaList: LifeAreaInfo[];
  /** Minuten Aktivität ohne Eintrag je Tag der Woche */
  unrecorded: Record<string, number>;
  /** Phönix der Woche aus Zunder, null ohne Feuer */
  phoenix: PhoenixWeek | null;
}

/** Woche, in der `day` liegt, mit dem Schnitt der vier Wochen davor. */
export async function getLifeWeek(
  userId: string,
  day: string,
): Promise<LifeWeekView> {
  const monday = mondayOf(day);
  const sunday = shiftDateKey(monday, 6);
  const [entries, areaOf, areaList, unrecorded, phoenix] = await Promise.all([
    listEntries(userId, shiftDateKey(monday, -28), sunday),
    areaResolver(userId),
    listAreas(userId, { includeArchived: true }),
    unrecordedMinutes(userId, monday, sunday),
    getPhoenixWeek(userId, isoWeekKey(monday)),
  ]);
  return {
    ...lifeWeek(entries, areaOf, monday),
    areaList,
    unrecorded,
    phoenix,
  };
}

export interface AreaStats {
  /** null = Zeit ohne Bereich */
  area: LifeAreaInfo | null;
  weeks: WeekTotal[];
  /** Projekte der letzten vier Wochen bis einschließlich der gewählten */
  projects: Array<{ projectPath: string | null; minutes: number }>;
}

/** Verlauf eines Bereichs bis zur Woche von `day`; `areaId` "none" = ohne Bereich. */
export async function getAreaStats(
  userId: string,
  areaId: string,
  day: string,
): Promise<AreaStats> {
  const monday = mondayOf(day);
  const area =
    areaId === NO_AREA
      ? null
      : ((await listAreas(userId, { includeArchived: true })).find(
          (a) => a.id === areaId,
        ) ?? null);
  if (areaId !== NO_AREA && !area) {
    throw new TrackingError("Lebensbereich nicht gefunden", 404);
  }
  const [entries, areaOf] = await Promise.all([
    listEntries(
      userId,
      shiftDateKey(monday, -(AREA_WEEKS - 1) * 7),
      shiftDateKey(monday, 6),
    ),
    areaResolver(userId),
  ]);
  const inArea = entries.filter(
    (entry) => (areaOf(entry.projectPath) ?? NO_AREA) === areaId,
  );
  const weeks = weeklyTotals(inArea, monday, AREA_WEEKS);

  const recentFrom = shiftDateKey(monday, -21);
  const to = shiftDateKey(monday, 6);
  const byProject = new Map<string | null, number>();
  for (const entry of inArea) {
    if (entry.date < recentFrom || entry.date > to) continue;
    if (!countsAsLifeTime(entry)) continue;
    byProject.set(
      entry.projectPath,
      (byProject.get(entry.projectPath) ?? 0) + entry.minutes,
    );
  }
  const projects = [...byProject.entries()]
    .map(([projectPath, minutes]) => ({ projectPath, minutes }))
    .sort((a, b) => b.minutes - a.minutes);
  return { area, weeks, projects };
}

/** Zunder-Ziele der Woche von `day` mit Zügen und Ist-Zeit. */
export async function getLifeGoals(
  userId: string,
  day: string,
): Promise<GoalWeek[]> {
  const monday = mondayOf(day);
  const [goals, entries, areaOf] = await Promise.all([
    listGoals(userId),
    listEntries(userId, monday, shiftDateKey(monday, 6)),
    areaResolver(userId),
  ]);
  return goalsOfWeek(goals, entries, areaOf, monday, isoWeekKey(monday));
}

export interface LifeInsights {
  /** TREND_WEEKS Wochen bis einschließlich der gewählten, älteste zuerst */
  weeks: WeekByArea[];
  neglected: NeglectedArea[];
  patterns: LifePatterns;
  /** Erster Tag des Muster-Zeitraums */
  patternsFrom: string;
}

/** Verlauf, vernachlässigte Bereiche und Muster bis zur Woche von `day`. */
export async function getLifeInsights(
  userId: string,
  day: string,
): Promise<LifeInsights> {
  const monday = mondayOf(day);
  const sunday = shiftDateKey(monday, 6);
  const today = berlinTodayKey();
  const [entries, areaOf, areas] = await Promise.all([
    listEntries(userId, shiftDateKey(monday, -(TREND_WEEKS - 1) * 7), sunday),
    areaResolver(userId),
    listAreas(userId),
  ]);
  const patternsFrom = shiftDateKey(monday, -(PATTERN_WEEKS - 1) * 7);
  return {
    weeks: weeklyByArea(entries, areaOf, monday, TREND_WEEKS, today),
    neglected: neglectedAreas(
      entries,
      areaOf,
      areas.map((a) => a.id),
      today < sunday ? today : sunday,
    ),
    patterns: lifePatterns(entries, patternsFrom, monday),
    patternsFrom,
  };
}
