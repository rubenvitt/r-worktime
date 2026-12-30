import { splitProjectPath } from "@/lib/timing/project-path";
import type { EntryKind } from "@/lib/tracking/classify";
import { doubleCountedMinutes } from "@/lib/tracking/overlaps";

export const NO_PROJECT = "(ohne Projekt)";

export interface SummaryInput {
  kind: EntryKind;
  minutes: number;
  projectPath: string | null;
  /** ISO-Zeitpunkte; ohne sie zählt der Eintrag nicht für overlapMinutes */
  start?: string;
  end?: string;
  /** Abwesenheit als Eigenschaft des Tags (RWT-24): keine Minuten, keine Uhrzeit */
  allDay?: boolean;
  /** Bei Abwesenheiten: Kalendertag, Typ und Anteil des Tags */
  date?: string;
  type?: string | null;
  dayShare?: number | null;
}

/** Abwesenheitstag, getrennt von den Summen */
export interface SummaryAbsence {
  date: string;
  type: string;
  /** Anteil des Tags: 1 = ganzer, 0,5 = halber Tag */
  dayShare: number;
}

/**
 * Summenregel bei Überlappung (RWT-21): totalMinutes zählt jede Minute nur
 * einmal, byKind, byTopLevel und byProject behalten die vollen Minuten jedes
 * Eintrags (eine Flamme parallel zur Arbeit gehört beiden). Die Differenz
 * steht in overlapMinutes.
 */
export interface Summary {
  /** Ohne Doppelzählung: Summe der Einträge minus overlapMinutes */
  totalMinutes: number;
  /** Minuten, die mehr als ein Eintrag abdeckt (doppelt gezählt in byKind usw.) */
  overlapMinutes: number;
  byKind: Record<EntryKind, number>;
  /** Erste Pfad-Ebene, z. B. "Work" oder "Ehrenamt" */
  byTopLevel: Record<string, number>;
  byProject: Record<string, number>;
  /** Abwesenheiten (Urlaub, Krankheit, Feiertag …) je Tag und Typ; zählen in keiner Summe */
  absences: SummaryAbsence[];
}

function add(map: Record<string, number>, key: string, minutes: number) {
  map[key] = (map[key] ?? 0) + minutes;
}

export function summarizeEntries(entries: SummaryInput[]): Summary {
  const summary: Summary = {
    totalMinutes: 0,
    overlapMinutes: 0,
    byKind: { work: 0, personal: 0 },
    byTopLevel: {},
    byProject: {},
    absences: [],
  };
  const absences = new Map<string, SummaryAbsence>();
  for (const entry of entries) {
    if (entry.allDay) {
      if (!entry.date || !entry.type) continue;
      // Mehrere Einträge eines Tags und Typs (Timing teilt Tage) zusammen, höchstens 1
      const key = `${entry.date}|${entry.type}`;
      const share = entry.dayShare ?? 1;
      const known = absences.get(key);
      absences.set(key, {
        date: entry.date,
        type: entry.type,
        dayShare: Math.min(
          1,
          Math.round(((known?.dayShare ?? 0) + share) * 100) / 100,
        ),
      });
      continue;
    }
    const path = entry.projectPath || NO_PROJECT;
    summary.totalMinutes += entry.minutes;
    summary.byKind[entry.kind] += entry.minutes;
    add(
      summary.byTopLevel,
      splitProjectPath(path)[0] ?? NO_PROJECT,
      entry.minutes,
    );
    add(summary.byProject, path, entry.minutes);
  }
  summary.absences = [...absences.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type),
  );
  const ranges = entries.flatMap((entry) =>
    !entry.allDay && entry.start && entry.end
      ? [{ start: new Date(entry.start), end: new Date(entry.end) }]
      : [],
  );
  summary.overlapMinutes = doubleCountedMinutes(ranges);
  summary.totalMinutes -= summary.overlapMinutes;
  return summary;
}
