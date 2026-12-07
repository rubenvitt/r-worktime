import {
  type AbsenceKind,
  AbsenceSource,
  AbsenceStatus,
  EntrySource,
} from "@prisma/client";
import { isAbsenceKind } from "@/lib/absences/kinds";
import { ADJUSTMENT_MARKER } from "@/lib/adjustment";
import { isDateKey } from "@/lib/dates";
import { joinTitleChain, splitProjectPath } from "@/lib/timing/project-path";
import { MAX_AGENT_CONTEXT_CHARS } from "@/services/agent-context.service";

// Hilfen für den Restore alter und neuer Backups (reine Funktionen, testbar).

export interface RestoreEntryInput {
  type: string;
  description?: string | null;
  source?: EntrySource | string | null;
}

/**
 * Quelle eines Backup-Eintrags. Backups vor der Timing-Migration kennen
 * `source` nicht – dann gelten dieselben Regeln wie in der Migration:
 * Saldo-Marker → ADJUSTMENT, Feiertag → HOLIDAY, sonst MANUAL.
 * Frühere Datei-Importe lassen sich aus Alt-Backups nicht erkennen.
 */
export function resolveRestoreSource(entry: RestoreEntryInput): EntrySource {
  if (
    entry.source &&
    (Object.values(EntrySource) as string[]).includes(entry.source)
  ) {
    return entry.source as EntrySource;
  }
  if (entry.description?.includes(ADJUSTMENT_MARKER)) {
    return EntrySource.ADJUSTMENT;
  }
  if (entry.type === "HOLIDAY") return EntrySource.HOLIDAY;
  return EntrySource.MANUAL;
}

/** Felder, die erst neuere Backups enthalten. */
export const SYNC_FIELDS = [
  "source",
  "externalId",
  "title",
  "notes",
  "projectPath",
  "billingStatus",
] as const;

type SyncField = (typeof SYNC_FIELDS)[number];

/**
 * Beim Überschreiben eines vorhandenen Eintrags (Abgleich über Datum und
 * Startzeit): Felder, die das Backup gar nicht liefert, vom vorhandenen
 * Eintrag übernehmen. Sonst würde ein Alt-Backup einen Sync-Eintrag zu
 * MANUAL ohne externalId herabstufen, und der nächste Sync legt ihn doppelt an.
 */
export function keepMissingSyncFields<
  T extends Record<SyncField, unknown>,
  E extends Record<SyncField, unknown>,
>(data: T, backupEntry: object, existing: E): T {
  const merged = { ...data };
  for (const field of SYNC_FIELDS) {
    if (!(field in backupEntry)) {
      (merged as Record<SyncField, unknown>)[field] = existing[field];
    }
  }
  return merged;
}

export interface RestoredSettings {
  weeklyWorkHours: number;
  workDays: number[];
  annualVacationDays: number;
  workProjectRoots: string[];
  /** Fehlt in älteren Backups: dann bleibt der bisherige Kontext */
  agentContext?: string;
}

const DEFAULT_RESTORED_SETTINGS: RestoredSettings = {
  weeklyWorkHours: 40,
  workDays: [1, 2, 3, 4, 5],
  annualVacationDays: 30,
  workProjectRoots: ["Work"],
};

function toFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Einstellungen aus einem Backup. Übernimmt nur Felder, die es noch gibt;
 * entfernte Felder alter Backups (Standardzeiten, Pause, Zeitzone, Sprache,
 * Theme, Benachrichtigung) werden ignoriert. Decimal-Werte kommen aus dem
 * Backup als String ("40") und werden in Zahlen umgewandelt.
 */
export function settingsFromBackup(raw: unknown): RestoredSettings {
  const source =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

  const weeklyWorkHours = toFiniteNumber(source.weeklyWorkHours);
  const annualVacationDays = toFiniteNumber(source.annualVacationDays);
  const workDays =
    Array.isArray(source.workDays) &&
    source.workDays.length > 0 &&
    source.workDays.every(
      (day) => Number.isInteger(day) && day >= 0 && day <= 6,
    )
      ? [...new Set(source.workDays as number[])]
      : DEFAULT_RESTORED_SETTINGS.workDays;
  // Ältere Backups kennen keine Arbeits-Wurzeln → Standard
  const workProjectRoots =
    Array.isArray(source.workProjectRoots) &&
    source.workProjectRoots.length > 0 &&
    source.workProjectRoots.every(
      (root) => typeof root === "string" && root.trim() !== "",
    )
      ? [...new Set(source.workProjectRoots as string[])]
      : DEFAULT_RESTORED_SETTINGS.workProjectRoots;

  return {
    weeklyWorkHours:
      weeklyWorkHours !== null && weeklyWorkHours > 0
        ? weeklyWorkHours
        : DEFAULT_RESTORED_SETTINGS.weeklyWorkHours,
    workDays,
    annualVacationDays:
      annualVacationDays !== null &&
      annualVacationDays >= 0 &&
      annualVacationDays <= 60
        ? annualVacationDays
        : DEFAULT_RESTORED_SETTINGS.annualVacationDays,
    workProjectRoots,
    ...(typeof source.agentContext === "string"
      ? { agentContext: source.agentContext.slice(0, MAX_AGENT_CONTEXT_CHARS) }
      : {}),
  };
}

export interface RestoredTravelDay {
  /** "YYYY-MM-DD" */
  date: string;
  isTravel: boolean;
}

/**
 * Reisetag-Festlegungen aus `userData` eines Backups. Ältere Backups kennen
 * `travelDays` nicht → null; dann darf ein Restore vorhandene Festlegungen
 * auch beim Ersetzen nicht löschen. Ungültige Zeilen fallen weg, bei
 * Dubletten gilt die letzte. Datum als Key oder ISO-Zeitstempel (@db.Date).
 */
export function travelDaysFromBackup(
  userData: unknown,
): RestoredTravelDay[] | null {
  if (!userData || typeof userData !== "object") return null;
  const raw = (userData as Record<string, unknown>).travelDays;
  if (!Array.isArray(raw)) return null;

  const byDate = new Map<string, boolean>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { date, isTravel } = item as Record<string, unknown>;
    if (typeof date !== "string" || typeof isTravel !== "boolean") continue;
    const key = date.slice(0, 10);
    if (!isDateKey(key)) continue;
    byDate.delete(key);
    byDate.set(key, isTravel);
  }
  return Array.from(byDate.entries())
    .map(([date, isTravel]) => ({ date, isTravel }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface RestoredAbsence {
  /** ID im Backup; Einträge verweisen über absenceId darauf */
  id: string;
  source: AbsenceSource;
  externalUid: string | null;
  kind: AbsenceKind;
  rawType: string | null;
  /** "YYYY-MM-DD", beide inklusive */
  startDate: string;
  endDate: string;
  halfDay: boolean;
  status: AbsenceStatus;
  sequence: number | null;
  /** ISO-Zeitstempel */
  lastSeenAt: string | null;
  /** Von Hand gelöschte/bearbeitete Tage; ältere Backups → [] */
  suppressedDates: string[];
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Abwesenheiten aus `userData` eines Backups. Ältere Backups kennen
 * `absences` nicht → null; dann fasst ein Restore vorhandene Abwesenheiten
 * nicht an. Ungültige Zeilen (unbekannte Art/Herkunft/Status, kaputtes oder
 * vertauschtes Datum, ohne ID) fallen weg.
 */
export function absencesFromBackup(
  userData: unknown,
): RestoredAbsence[] | null {
  if (!userData || typeof userData !== "object") return null;
  const raw = (userData as Record<string, unknown>).absences;
  if (!Array.isArray(raw)) return null;

  const result: RestoredAbsence[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = optionalString(row.id);
    const startDate =
      typeof row.startDate === "string" ? row.startDate.slice(0, 10) : "";
    const endDate =
      typeof row.endDate === "string" ? row.endDate.slice(0, 10) : "";
    if (
      !id ||
      !isAbsenceKind(row.kind) ||
      !(Object.values(AbsenceSource) as unknown[]).includes(row.source) ||
      !(Object.values(AbsenceStatus) as unknown[]).includes(row.status) ||
      !isDateKey(startDate) ||
      !isDateKey(endDate) ||
      startDate > endDate
    ) {
      continue;
    }
    result.push({
      id,
      source: row.source as AbsenceSource,
      externalUid: optionalString(row.externalUid),
      kind: row.kind,
      rawType: optionalString(row.rawType),
      startDate,
      endDate,
      halfDay: row.halfDay === true,
      status: row.status as AbsenceStatus,
      sequence: Number.isInteger(row.sequence)
        ? (row.sequence as number)
        : null,
      lastSeenAt: optionalString(row.lastSeenAt),
      suppressedDates: Array.isArray(row.suppressedDates)
        ? Array.from(
            new Set(
              row.suppressedDates.filter(
                (d): d is string => typeof d === "string" && isDateKey(d),
              ),
            ),
          ).sort()
        : [],
    });
  }
  return result;
}

/**
 * absenceId eines wiederhergestellten Eintrags: alte ID → neue ID. Verweist
 * der Eintrag auf eine Abwesenheit, die nicht wiederhergestellt wurde, wird
 * er entkoppelt (null). Fehlt das Feld (älteres Backup) → undefined, damit
 * ein Update die vorhandene Verknüpfung behält.
 */
export function restoreAbsenceId(
  entry: { absenceId?: string | null },
  restoredIds: ReadonlyMap<string, string>,
): string | null | undefined {
  if (!("absenceId" in entry)) return undefined;
  if (!entry.absenceId) return null;
  return restoredIds.get(entry.absenceId) ?? null;
}

export interface RestoredProject {
  /** Normalisierter Pfad; das Projekt wird über ihn abgeglichen, nicht über die ID */
  path: string;
  name: string;
  color: string | null;
  work: boolean;
  /** ISO-Zeitstempel */
  archivedAt: string | null;
  timingPaths: string[];
  /** Bereich (ID im Backup), nur an Wurzeln; undefined = älteres Backup ohne Bereiche */
  areaId?: string | null;
}

function normalizedPath(value: unknown): string {
  return typeof value === "string"
    ? joinTitleChain(splitProjectPath(value))
    : "";
}

/** Anzahl der Pfadsegmente; Eltern stehen so vor ihren Kindern */
function projectDepth(path: string): number {
  return splitProjectPath(path).length;
}

/**
 * Projektbaum aus `userData` eines Backups, Eltern vor Kindern. Ältere
 * Backups kennen `projects` nicht → null; dann fasst ein Restore die
 * Projekte nicht an. Zeilen ohne Pfad fallen weg, bei Dubletten gilt die
 * letzte. Der Name ist das letzte Pfadsegment.
 */
export function projectsFromBackup(
  userData: unknown,
): RestoredProject[] | null {
  if (!userData || typeof userData !== "object") return null;
  const raw = (userData as Record<string, unknown>).projects;
  if (!Array.isArray(raw)) return null;

  const byPath = new Map<string, RestoredProject>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const path = normalizedPath(row.path);
    if (!path) continue;
    const segments = splitProjectPath(path);
    const archivedAt = optionalString(row.archivedAt);
    byPath.set(path, {
      path,
      name: segments[segments.length - 1],
      color: optionalString(row.color),
      work: row.work === true,
      archivedAt:
        archivedAt && !Number.isNaN(new Date(archivedAt).getTime())
          ? archivedAt
          : null,
      timingPaths: Array.isArray(row.timingPaths)
        ? [...new Set(row.timingPaths.map(normalizedPath).filter(Boolean))]
        : [],
      ...("areaId" in row && { areaId: optionalString(row.areaId) }),
    });
  }
  return [...byPath.values()].sort(
    (a, b) =>
      projectDepth(a.path) - projectDepth(b.path) ||
      a.path.localeCompare(b.path),
  );
}

export interface RestoredPersonalEntry {
  /** ID im Backup: stabile Identität, auch wenn der Eintrag inzwischen zur Arbeit gewandert ist */
  id: string | null;
  /** "YYYY-MM-DD" */
  date: string;
  /** ISO-Zeitstempel */
  startTime: string;
  endTime: string;
  /** Stunden */
  duration: number;
  title: string | null;
  notes: string | null;
  projectPath: string | null;
  externalId: string | null;
  source: EntrySource;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(new Date(value).getTime());
}

/**
 * Private Einträge aus `userData` eines Backups. Ältere Backups kennen
 * `personalEntries` nicht → null; dann fasst ein Restore die private Zeit
 * nicht an. Ungültige Zeilen (Datum, Zeiten, Dauer) fallen weg; eine
 * unbekannte Quelle gilt als MANUAL.
 */
export function personalEntriesFromBackup(
  userData: unknown,
): RestoredPersonalEntry[] | null {
  if (!userData || typeof userData !== "object") return null;
  const raw = (userData as Record<string, unknown>).personalEntries;
  if (!Array.isArray(raw)) return null;

  const result: RestoredPersonalEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const date = typeof row.date === "string" ? row.date.slice(0, 10) : "";
    const duration = Number.parseFloat(String(row.duration));
    if (
      !isDateKey(date) ||
      !isTimestamp(row.startTime) ||
      !isTimestamp(row.endTime) ||
      new Date(row.endTime) < new Date(row.startTime) ||
      !Number.isFinite(duration) ||
      duration < 0
    ) {
      continue;
    }
    result.push({
      id: optionalString(row.id),
      date,
      startTime: row.startTime,
      endTime: row.endTime,
      duration,
      title: optionalString(row.title),
      notes: optionalString(row.notes),
      projectPath: normalizedPath(row.projectPath) || null,
      externalId: optionalString(row.externalId),
      source: (Object.values(EntrySource) as unknown[]).includes(row.source)
        ? (row.source as EntrySource)
        : EntrySource.MANUAL,
    });
  }
  return result;
}

export interface RestoredLifeArea {
  /** ID im Backup; Projekte verweisen über areaId darauf */
  id: string;
  name: string;
  color: string | null;
  sort: number;
  zunderAreaId: string | null;
  /** ISO-Zeitstempel */
  archivedAt: string | null;
}

/**
 * Lebensbereiche aus `userData` eines Backups. Ältere Backups kennen
 * `lifeAreas` nicht → null. Zeilen ohne ID oder Namen fallen weg.
 */
export function lifeAreasFromBackup(
  userData: unknown,
): RestoredLifeArea[] | null {
  if (!userData || typeof userData !== "object") return null;
  const raw = (userData as Record<string, unknown>).lifeAreas;
  if (!Array.isArray(raw)) return null;

  const result: RestoredLifeArea[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = optionalString(row.id);
    const name = typeof row.name === "string" ? row.name.trim() : "";
    if (!id || !name) continue;
    const archivedAt = optionalString(row.archivedAt);
    result.push({
      id,
      name: name.slice(0, 200),
      color: optionalString(row.color),
      sort: Number.isInteger(row.sort) ? (row.sort as number) : 0,
      zunderAreaId: optionalString(row.zunderAreaId),
      archivedAt:
        archivedAt && !Number.isNaN(new Date(archivedAt).getTime())
          ? archivedAt
          : null,
    });
  }
  return result;
}

export interface RestoredCaptureRule {
  kind: "app" | "host";
  key: string;
  /** Regeln hängen am Projekt; im Backup über den Pfad, weil Projekt-IDs beim Restore neu entstehen */
  projectPath: string;
}

/**
 * Regeln „App oder Host → Projekt“ aus `userData` eines Backups. Ältere
 * Backups kennen `captureRules` nicht → null. Ungültige Zeilen fallen weg.
 */
export function captureRulesFromBackup(
  userData: unknown,
): RestoredCaptureRule[] | null {
  if (!userData || typeof userData !== "object") return null;
  const raw = (userData as Record<string, unknown>).captureRules;
  if (!Array.isArray(raw)) return null;

  const result: RestoredCaptureRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const key = typeof row.key === "string" ? row.key.trim() : "";
    const projectPath = normalizedPath(row.projectPath);
    if ((row.kind !== "app" && row.kind !== "host") || !key || !projectPath) {
      continue;
    }
    result.push({ kind: row.kind, key: key.slice(0, 300), projectPath });
  }
  return result;
}
