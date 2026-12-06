// Lebenszeit nach Bereich: reine Auswertung ohne Datenbank, damit testbar.

import { isAdjustmentEntry } from "@/lib/adjustment-marker";
import { shiftDateKey } from "@/lib/dates";
import { EntryType } from "@/types/database";

/** Schlüssel für Einträge ohne Projekt oder ohne Bereich */
export const NO_AREA = "none";

export interface LifeEntry {
  kind: "work" | "personal";
  /** EntryType-Wert bei Arbeit, sonst null (Prisma- und App-Enum haben dieselben Werte) */
  type: string | null;
  /** "YYYY-MM-DD" */
  date: string;
  minutes: number;
  projectPath: string | null;
  /** EntrySource; ADJUSTMENT = Anfangssaldo */
  source: string;
  /** Altdaten erkennen den Saldo nur am Text-Marker */
  title?: string | null;
}

/**
 * Verbrachte Zeit: private Einträge und Arbeit. Urlaub, Krank, Feiertag und
 * Überstundenabbau füllen nur das Soll und zählen hier nicht, der
 * Anfangssaldo ist eine Buchung und keine Zeit.
 */
export function countsAsLifeTime(entry: LifeEntry): boolean {
  if (entry.kind === "personal") return true;
  if (isAdjustmentEntry({ source: entry.source, description: entry.title }))
    return false;
  return entry.type === EntryType.WORK || entry.type === EntryType.OVERTIME;
}

export interface LifeDay {
  date: string;
  minutes: number;
  byArea: Record<string, number>;
}

export interface LifeAreaWeek {
  /** Bereichs-ID oder NO_AREA */
  key: string;
  minutes: number;
  /** Schnitt je Woche über die vier Wochen davor */
  average: number;
}

export interface LifeWeek {
  from: string;
  to: string;
  minutes: number;
  workMinutes: number;
  personalMinutes: number;
  days: LifeDay[];
  /** Nach Minuten der Woche, dann nach Schnitt absteigend; ohne Zeit fallen weg */
  areas: LifeAreaWeek[];
}

/**
 * Woche ab `monday` nach Bereich, dazu der Schnitt der vier Wochen davor.
 * `entries` darf mehr enthalten; gezählt wird nur, was in die Zeiträume fällt.
 */
export function lifeWeek(
  entries: LifeEntry[],
  areaOf: (projectPath: string | null) => string | null,
  monday: string,
): LifeWeek {
  const to = shiftDateKey(monday, 6);
  const historyFrom = shiftDateKey(monday, -28);
  const days: LifeDay[] = Array.from({ length: 7 }, (_, i) => ({
    date: shiftDateKey(monday, i),
    minutes: 0,
    byArea: {},
  }));
  const week = new Map<string, number>();
  const history = new Map<string, number>();
  let workMinutes = 0;
  let personalMinutes = 0;

  for (const entry of entries) {
    if (!countsAsLifeTime(entry)) continue;
    const key = areaOf(entry.projectPath) ?? NO_AREA;
    if (entry.date >= monday && entry.date <= to) {
      const day = days.find((d) => d.date === entry.date);
      if (!day) continue;
      day.minutes += entry.minutes;
      day.byArea[key] = (day.byArea[key] ?? 0) + entry.minutes;
      week.set(key, (week.get(key) ?? 0) + entry.minutes);
      if (entry.kind === "work") workMinutes += entry.minutes;
      else personalMinutes += entry.minutes;
    } else if (entry.date >= historyFrom && entry.date < monday) {
      history.set(key, (history.get(key) ?? 0) + entry.minutes);
    }
  }

  const keys = new Set([...week.keys(), ...history.keys()]);
  const areas = [...keys]
    .map((key) => ({
      key,
      minutes: week.get(key) ?? 0,
      average: Math.round((history.get(key) ?? 0) / 4),
    }))
    .sort((a, b) => b.minutes - a.minutes || b.average - a.average);

  return {
    from: monday,
    to,
    minutes: workMinutes + personalMinutes,
    workMinutes,
    personalMinutes,
    days,
    areas,
  };
}

export interface WeekTotal {
  from: string;
  minutes: number;
}

/** Minuten je Woche für die `count` Wochen bis einschließlich `monday`. */
export function weeklyTotals(
  entries: LifeEntry[],
  monday: string,
  count: number,
): WeekTotal[] {
  const weeks = Array.from({ length: count }, (_, i) => ({
    from: shiftDateKey(monday, (i - count + 1) * 7),
    minutes: 0,
  }));
  for (const entry of entries) {
    if (!countsAsLifeTime(entry)) continue;
    const week = weeks.find(
      (w) => entry.date >= w.from && entry.date <= shiftDateKey(w.from, 6),
    );
    if (week) week.minutes += entry.minutes;
  }
  return weeks;
}
