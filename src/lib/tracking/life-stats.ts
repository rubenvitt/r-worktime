// Lebenszeit nach Bereich: reine Auswertung ohne Datenbank, damit testbar.

import { isAdjustmentEntry } from "@/lib/adjustment-marker";
import { BERLIN_TIME_ZONE, shiftDateKey, weekdayOfKey } from "@/lib/dates";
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
  /** ISO-Zeitpunkte; ohne sie fehlt der Eintrag nur in Tageszeit-Auswertungen */
  start?: string;
  end?: string;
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
  return weeklyByArea(entries, () => null, monday, count).map(
    ({ from, minutes }) => ({ from, minutes }),
  );
}

export interface WeekByArea extends WeekTotal {
  workMinutes: number;
  personalMinutes: number;
  byArea: Record<string, number>;
  /** Arbeit Mo–Fr vor 6 oder ab 18 Uhr */
  workEvening: number;
  /** Arbeit am Samstag und Sonntag */
  workWeekend: number;
  /** Deutlich über oder unter dem Median der Wochen mit Zeit; laufende Woche nie */
  outlier: "high" | "low" | null;
}

/** Ab diesem Faktor über bzw. unter dem Median gilt eine Woche als Ausreißer */
const OUTLIER_HIGH = 1.4;
const OUTLIER_LOW = 0.6;

/**
 * Wochen bis einschließlich `monday` nach Bereich, mit Arbeit am Abend und am
 * Wochenende. Wochen ab `today` (laufend oder künftig) markiert sie nie als Ausreißer.
 */
export function weeklyByArea(
  entries: LifeEntry[],
  areaOf: (projectPath: string | null) => string | null,
  monday: string,
  count: number,
  today?: string,
): WeekByArea[] {
  const weeks: WeekByArea[] = Array.from({ length: count }, (_, i) => ({
    from: shiftDateKey(monday, (i - count + 1) * 7),
    minutes: 0,
    workMinutes: 0,
    personalMinutes: 0,
    byArea: {},
    workEvening: 0,
    workWeekend: 0,
    outlier: null,
  }));
  const weekOf = (date: string) =>
    weeks.find((w) => date >= w.from && date <= shiftDateKey(w.from, 6));

  for (const entry of entries) {
    if (!countsAsLifeTime(entry)) continue;
    const week = weekOf(entry.date);
    if (!week) continue;
    const key = areaOf(entry.projectPath) ?? NO_AREA;
    week.minutes += entry.minutes;
    week.byArea[key] = (week.byArea[key] ?? 0) + entry.minutes;
    if (entry.kind === "personal") {
      week.personalMinutes += entry.minutes;
      continue;
    }
    week.workMinutes += entry.minutes;
    for (const slice of hourSlices(entry)) {
      const sliceWeek = weekOf(slice.date);
      if (!sliceWeek) continue;
      if (slice.weekday >= 5) sliceWeek.workWeekend += slice.minutes;
      else if (slice.hour < 6 || slice.hour >= 18)
        sliceWeek.workEvening += slice.minutes;
    }
  }
  for (const week of weeks) {
    week.workEvening = Math.round(week.workEvening);
    week.workWeekend = Math.round(week.workWeekend);
  }

  // Wochen vor der ersten erfassten Zeit sind kein Ausreißer, sondern vor dem Anfang
  const first = weeks.findIndex((w) => w.minutes > 0);
  const finished = (first < 0 ? [] : weeks.slice(first)).filter(
    (w) => !today || shiftDateKey(w.from, 6) < today,
  );
  const withTime = finished
    .map((w) => w.minutes)
    .filter((m) => m > 0)
    .sort((a, b) => a - b);
  // Unter vier Wochen mit Zeit ist der Median zu wackelig
  if (withTime.length >= 4) {
    const median = withTime[Math.floor(withTime.length / 2)];
    for (const week of finished) {
      if (week.minutes > median * OUTLIER_HIGH) week.outlier = "high";
      else if (week.minutes < median * OUTLIER_LOW) week.outlier = "low";
    }
  }
  return weeks;
}

export interface HourSlice {
  /** Berliner Kalendertag */
  date: string;
  /** 0 = Montag … 6 = Sonntag */
  weekday: number;
  /** Berliner Stunde 0–23 */
  hour: number;
  minutes: number;
}

const HOUR_MS = 3_600_000;

const berlinHour = new Intl.DateTimeFormat("en-GB", {
  timeZone: BERLIN_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
});

/**
 * Teilt einen Eintrag an vollen Stunden in Berliner Ortszeit. Volle UTC-Stunden
 * sind auch in Berlin volle Stunden, so stimmt das auch über die Zeitumstellung.
 * Massen-Auffüllung trägt erfundene Uhrzeiten und fällt hier weg.
 */
export function hourSlices(entry: LifeEntry): HourSlice[] {
  if (!entry.start || !entry.end || entry.source === "BULK_FILL") return [];
  const end = Date.parse(entry.end);
  const slices: HourSlice[] = [];
  for (let at = Date.parse(entry.start); at < end; ) {
    const next = Math.min(end, (Math.floor(at / HOUR_MS) + 1) * HOUR_MS);
    const parts = Object.fromEntries(
      berlinHour.formatToParts(at).map((p) => [p.type, p.value]),
    );
    const date = `${parts.year}-${parts.month}-${parts.day}`;
    slices.push({
      date,
      weekday: (weekdayOfKey(date) + 6) % 7,
      hour: Number(parts.hour),
      minutes: (next - at) / 60_000,
    });
    at = next;
  }
  return slices;
}

export interface NeglectedArea {
  key: string;
  /** Letzter Tag mit Zeit im Bereich */
  lastDate: string;
  /** Tage seit lastDate bis zum Stichtag */
  daysSince: number;
  /** Schnitt je Woche in den 4 Wochen bis lastDate */
  usualWeekly: number;
}

/** Ab so vielen Tagen ohne Zeit gilt ein Bereich als vernachlässigt */
export const NEGLECT_DAYS = 14;
/** Nur Bereiche, die vorher mindestens so viele Minuten je Woche hatten */
export const NEGLECT_MIN_WEEKLY = 30;

/**
 * Bereiche, die früher regelmäßig Zeit hatten (NEGLECT_MIN_WEEKLY) und seit mindestens
 * NEGLECT_DAYS Tagen keine mehr.
 * `asOf` ist der Stichtag (Sonntag der Woche, in der laufenden Woche heute);
 * Bereiche ohne jede Zeit in `entries` gelten nicht als vernachlässigt.
 */
export function neglectedAreas(
  entries: LifeEntry[],
  areaOf: (projectPath: string | null) => string | null,
  areaIds: string[],
  asOf: string,
): NeglectedArea[] {
  const byArea = new Map<string, LifeEntry[]>();
  for (const entry of entries) {
    if (entry.date > asOf || !countsAsLifeTime(entry)) continue;
    const key = areaOf(entry.projectPath);
    if (!key || !areaIds.includes(key)) continue;
    const list = byArea.get(key);
    if (list) list.push(entry);
    else byArea.set(key, [entry]);
  }
  const result: NeglectedArea[] = [];
  for (const [key, list] of byArea) {
    const lastDate = list.reduce((max, e) => (e.date > max ? e.date : max), "");
    const daysSince = Math.round(
      (Date.parse(asOf) - Date.parse(lastDate)) / 86_400_000,
    );
    if (daysSince < NEGLECT_DAYS) continue;
    const usualFrom = shiftDateKey(lastDate, -27);
    const usual = list
      .filter((e) => e.date >= usualFrom)
      .reduce((sum, e) => sum + e.minutes, 0);
    const usualWeekly = Math.round(usual / 4);
    // Ein einzelner kurzer Eintrag vor Monaten macht keinen Bereich, der fehlt
    if (usualWeekly < NEGLECT_MIN_WEEKLY) continue;
    result.push({ key, lastDate, daysSince, usualWeekly });
  }
  return result.sort((a, b) => b.usualWeekly - a.usualWeekly);
}

export interface Fragmentation {
  blocks: number;
  /** Blöcke unter SHORT_BLOCK Minuten */
  shortBlocks: number;
  /** Minuten in kurzen Blöcken */
  shortMinutes: number;
  /** Median der Blocklänge in Minuten */
  medianMinutes: number;
}

export const SHORT_BLOCK = 30;

export interface LifePatterns {
  /** [Wochentag 0 = Mo][Stunde] → Minuten über alle Wochen des Zeitraums */
  heatmap: number[][];
  week: Fragmentation;
  range: Fragmentation;
}

/**
 * Wann Zeit anfällt und wie zerstückelt sie ist: für die Woche ab `monday`
 * und für den Zeitraum `from` bis Sonntag dieser Woche. Ohne Massen-Auffüllung.
 */
export function lifePatterns(
  entries: LifeEntry[],
  from: string,
  monday: string,
): LifePatterns {
  const sunday = shiftDateKey(monday, 6);
  const heatmap = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => 0),
  );
  const range: number[] = [];
  const week: number[] = [];
  for (const entry of entries) {
    if (entry.date < from || entry.date > sunday) continue;
    if (!countsAsLifeTime(entry) || entry.source === "BULK_FILL") continue;
    range.push(entry.minutes);
    if (entry.date >= monday) week.push(entry.minutes);
    for (const slice of hourSlices(entry)) {
      if (slice.date >= from && slice.date <= sunday)
        heatmap[slice.weekday][slice.hour] += slice.minutes;
    }
  }
  return {
    heatmap: heatmap.map((row) => row.map(Math.round)),
    week: fragmentation(week),
    range: fragmentation(range),
  };
}

function fragmentation(lengths: number[]): Fragmentation {
  const short = lengths.filter((m) => m < SHORT_BLOCK);
  const sorted = [...lengths].sort((a, b) => a - b);
  return {
    blocks: lengths.length,
    shortBlocks: short.length,
    shortMinutes: short.reduce((sum, m) => sum + m, 0),
    medianMinutes: sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0,
  };
}

/** Ziel aus Zunder, wie worktime es speichert */
/** Phönix einer Woche aus Zunder: geplante Feuer-Schritte und Flammen (Deep-Work-Blöcke). */
export interface PhoenixWeek {
  /** ISO-Woche „JJJJ-Www“ */
  week: string;
  steps: number;
  stepsDone: number;
  flames: number;
  flamesDone: number;
  /** Beendete Flammen-Minuten der Flammen dieser Woche */
  flameMinutes: number;
}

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
