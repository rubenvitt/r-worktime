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

/** Ziel aus Zunder, wie worktime es speichert */
export interface GoalMirror {
  id: string;
  name: string;
  emoji: string | null;
  lead: string | null;
  leadPerWeek: number | null;
  state: string;
  startsOn: string | null;
  endsOn: string | null;
  rank: string | null;
  projects: string[];
  /** Züge je ISO-Woche, z. B. { "2026-W49": 3 } */
  doneByWeek: Record<string, number>;
}

export interface GoalWeek {
  id: string;
  name: string;
  emoji: string | null;
  lead: string | null;
  leadPerWeek: number | null;
  /** Züge in der Woche */
  done: number;
  /** Ist-Zeit auf den Projekten des Ziels (genauer Pfad, wie Zunder zählt) */
  minutes: number;
  /** Bereich mit der meisten Zeit, sonst der des ersten Projekts; NO_AREA ohne */
  areaKey: string;
  hasProjects: boolean;
}

/**
 * Ziele einer Woche: aktive, deren Zeitraum die Woche berührt, und abgeschlossene,
 * die in der Woche Züge hatten. Sortiert nach rank (fehlend zuletzt), dann Name.
 */
export function goalsOfWeek(
  goals: GoalMirror[],
  entries: LifeEntry[],
  areaOf: (projectPath: string | null) => string | null,
  monday: string,
  weekKey: string,
): GoalWeek[] {
  const sunday = shiftDateKey(monday, 6);
  const byPath = new Map<string, number>();
  for (const entry of entries) {
    if (entry.date < monday || entry.date > sunday) continue;
    if (!entry.projectPath || !countsAsLifeTime(entry)) continue;
    byPath.set(
      entry.projectPath,
      (byPath.get(entry.projectPath) ?? 0) + entry.minutes,
    );
  }
  return goals
    .filter((goal) => {
      const done = goal.doneByWeek[weekKey] ?? 0;
      const inRange =
        (!goal.startsOn || goal.startsOn <= sunday) &&
        (!goal.endsOn || goal.endsOn >= monday);
      return (goal.state === "active" && inRange) || done > 0;
    })
    .sort(
      (a, b) =>
        (a.rank === null ? 1 : 0) - (b.rank === null ? 1 : 0) ||
        (a.rank ?? "").localeCompare(b.rank ?? "") ||
        a.name.localeCompare(b.name),
    )
    .map((goal) => {
      const projects = [...new Set(goal.projects)];
      const areaMinutes = new Map<string, number>();
      let minutes = 0;
      for (const path of projects) {
        const value = byPath.get(path) ?? 0;
        minutes += value;
        const area = areaOf(path);
        if (area) areaMinutes.set(area, (areaMinutes.get(area) ?? 0) + value);
      }
      const ranked = [...areaMinutes.entries()].sort((a, b) => b[1] - a[1]);
      const firstArea = projects.map(areaOf).find((area) => area !== null);
      return {
        id: goal.id,
        name: goal.name,
        emoji: goal.emoji,
        lead: goal.lead,
        leadPerWeek: goal.leadPerWeek,
        done: goal.doneByWeek[weekKey] ?? 0,
        minutes,
        areaKey: (ranked[0]?.[1] ? ranked[0][0] : firstArea) ?? NO_AREA,
        hasProjects: projects.length > 0,
      };
    });
}
