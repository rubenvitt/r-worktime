import { EntrySource, type EntryType } from "@prisma/client";
import { berlinDateKey, berlinDayStart } from "@/lib/dates";
import { detectEntryType } from "@/lib/schemas/timing-import";
import type { TimingApiTimeEntry } from "./client";
import { joinTitleChain, matchesProjectRoot } from "./project-path";

/** Ein für den Sync aufbereiteter Timing-Eintrag (noch ohne userId). */
export interface SyncEntryData {
  externalId: string;
  /** Berlin-Kalendertag des Starts, "YYYY-MM-DD" */
  dateKey: string;
  startTime: Date;
  endTime: Date;
  /** Stunden, 2 Nachkommastellen */
  duration: number;
  type: EntryType;
  description: string | null;
  title: string | null;
  notes: string | null;
  projectPath: string;
  billingStatus: string | null;
}

/**
 * Privater Eintrag aus Timing: alles außerhalb der Arbeits-Wurzeln, auch ohne
 * Projekt (worktime zählt jeden Pfad außerhalb der Wurzeln als privat).
 */
export interface PersonalSyncData {
  externalId: string;
  dateKey: string;
  startTime: Date;
  endTime: Date;
  duration: number;
  title: string | null;
  notes: string | null;
  projectPath: string | null;
}

export type SkipReason = "running" | "noProject" | "outsideRoots" | "invalid";

export type MapResult =
  | { kept: true; entry: SyncEntryData }
  | { kept: false; reason: SkipReason };

export interface FilterStats {
  fetched: number;
  kept: number;
  skipped: Record<SkipReason, number>;
}

function roundHours(hours: number): number {
  return Number(hours.toFixed(2));
}

export function mapApiEntry(
  entry: TimingApiTimeEntry,
  projectRoots: string[],
): MapResult {
  if (entry.is_running) return { kept: false, reason: "running" };

  const chain = entry.project?.title_chain;
  const projectPath = Array.isArray(chain) ? joinTitleChain(chain) : "";
  if (!projectPath) return { kept: false, reason: "noProject" };
  if (!matchesProjectRoot(projectPath, projectRoots)) {
    return { kept: false, reason: "outsideRoots" };
  }

  const times = entryTimes(entry);
  if (!times) return { kept: false, reason: "invalid" };
  const { externalId, startTime, endTime, seconds } = times;

  const title = entry.title?.trim() || null;
  const notes = entry.notes?.trim() || null;

  return {
    kept: true,
    entry: {
      externalId,
      dateKey: berlinDateKey(startTime),
      startTime,
      endTime,
      duration: roundHours(seconds / 3600),
      type: detectEntryType(projectPath),
      // Kompatibilität: Suche und Anzeige nutzen weiterhin description
      description: [title, notes].filter(Boolean).join(" - ") || null,
      title,
      notes,
      projectPath,
      billingStatus: entry.billing_status || null,
    },
  };
}

/** ID, Zeiten und Dauer eines abgeschlossenen Eintrags; null, wenn etwas fehlt. */
function entryTimes(entry: TimingApiTimeEntry) {
  if (typeof entry.self !== "string" || !entry.self || !entry.end_date) {
    return null;
  }
  const startTime = new Date(entry.start_date);
  const endTime = new Date(entry.end_date);
  if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime())) {
    return null;
  }
  const seconds =
    typeof entry.duration === "number" && Number.isFinite(entry.duration)
      ? entry.duration
      : (endTime.getTime() - startTime.getTime()) / 1000;
  if (seconds < 0) return null;
  return { externalId: entry.self, startTime, endTime, seconds };
}

/** Privater Eintrag oder null (läuft noch, gehört zur Arbeit, ungültig). */
export function mapPersonalEntry(
  entry: TimingApiTimeEntry,
  projectRoots: string[],
): PersonalSyncData | null {
  if (entry.is_running) return null;
  const chain = entry.project?.title_chain;
  const projectPath =
    (Array.isArray(chain) ? joinTitleChain(chain) : "") || null;
  if (projectPath && matchesProjectRoot(projectPath, projectRoots)) return null;
  const times = entryTimes(entry);
  if (!times) return null;
  return {
    externalId: times.externalId,
    dateKey: berlinDateKey(times.startTime),
    startTime: times.startTime,
    endTime: times.endTime,
    duration: roundHours(times.seconds / 3600),
    title: entry.title?.trim() || null,
    notes: entry.notes?.trim() || null,
    projectPath,
  };
}

export function filterAndMapEntries(
  entries: TimingApiTimeEntry[],
  projectRoots: string[],
): {
  entries: SyncEntryData[];
  personal: PersonalSyncData[];
  stats: FilterStats;
} {
  const stats: FilterStats = {
    fetched: entries.length,
    kept: 0,
    skipped: { running: 0, noProject: 0, outsideRoots: 0, invalid: 0 },
  };
  const kept: SyncEntryData[] = [];
  const personal: PersonalSyncData[] = [];

  for (const entry of entries) {
    const result = mapApiEntry(entry, projectRoots);
    if (result.kept) {
      kept.push(result.entry);
      stats.kept++;
    } else {
      stats.skipped[result.reason]++;
      if (result.reason === "outsideRoots" || result.reason === "noProject") {
        const data = mapPersonalEntry(entry, projectRoots);
        if (data) personal.push(data);
      }
    }
  }
  return { entries: kept, personal, stats };
}

/** Felder des privaten Eintrags, wie der Timing-Sync sie schreibt (ohne userId). */
export function toPersonalRow(entry: PersonalSyncData) {
  return {
    date: berlinDayStart(entry.dateKey),
    startTime: entry.startTime,
    endTime: entry.endTime,
    duration: entry.duration,
    title: entry.title,
    notes: entry.notes,
    projectPath: entry.projectPath,
    externalId: entry.externalId,
    source: EntrySource.TIMING_SYNC,
  };
}

/** Felder des lokalen Eintrags, wie der Timing-Sync sie schreibt (ohne userId). */
export function toSyncEntryRow(entry: SyncEntryData) {
  return {
    date: berlinDayStart(entry.dateKey),
    startTime: entry.startTime,
    endTime: entry.endTime,
    duration: entry.duration,
    type: entry.type,
    description: entry.description,
    title: entry.title,
    notes: entry.notes,
    projectPath: entry.projectPath,
    externalId: entry.externalId,
    billingStatus: entry.billingStatus,
    source: EntrySource.TIMING_SYNC,
    importLogId: null,
  };
}
