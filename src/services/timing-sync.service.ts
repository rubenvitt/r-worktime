import {
  EntrySource,
  type Prisma,
  type TimingIntegration,
} from "@prisma/client";
import { suppressAbsenceDays } from "@/lib/absences/suppress";
import { decryptSecret } from "@/lib/crypto";
import {
  berlinDayStart,
  berlinTodayKey,
  dateKeyFromDbDate,
  isDateKey,
  shiftDateKey,
} from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { createTimingClient, type DateRange } from "@/lib/timing/client";
import { MAX_SYNC_WINDOW_DAYS } from "@/lib/timing/constants";
import {
  type FilterStats,
  filterAndMapEntries,
  toPersonalRow,
  toSyncEntryRow,
} from "@/lib/timing/mapping";
import {
  type ExistingEntry,
  planPersonalSync,
  planSync,
} from "@/lib/timing/plan-sync";
import {
  type HolidayPushStats,
  pushHolidaysToTiming,
} from "@/services/holiday-timing.service";
import { overtimeService } from "@/services/overtime.service";
import {
  aliasTimingEntry,
  loadTimingAliases,
} from "@/services/project.service";
import {
  pushPendingSickEntries,
  type SickPushStats,
} from "@/services/sick-timing.service";
import { getWorkRoots } from "@/services/work-roots.service";

export const SYNC_STATUS_SUCCESS = "SUCCESS";
export const SYNC_STATUS_FAILED = "FAILED";

/** Obergrenze für manuelle Zeiträume (Rate-Limit der API: 500 Requests/Stunde). */
export const MAX_SYNC_RANGE_DAYS = MAX_SYNC_WINDOW_DAYS;

const TRANSACTION_TIMEOUT_MS = 120_000;
const MAX_ERROR_LENGTH = 500;

export type SyncTrigger = "manual" | "scheduler";

export interface SyncStats {
  from: string;
  to: string;
  trigger: SyncTrigger;
  fetched: number;
  kept: number;
  skipped: FilterStats["skipped"];
  created: number;
  updated: number;
  unchanged: number;
  deleted: number;
  replacedFileImports: number;
  conflicts: number;
  /** Private Einträge (außerhalb der Arbeits-Wurzeln); fehlt in alten Läufen */
  personal?: {
    kept: number;
    created: number;
    updated: number;
    unchanged: number;
    deleted: number;
    conflicts: number;
  };
  /** Feiertage nach Timing; null, wenn ausgeschaltet */
  holidays: HolidayPushStats | null;
  /** Krank-Einträge nach Timing; null ohne Krank-Projekt */
  sick: SickPushStats | null;
  durationMs: number;
}

export interface SyncOptions {
  trigger: SyncTrigger;
  /** Optionaler Zeitraum (Backfill); sonst das rollierende Fenster */
  range?: DateRange;
  /** Nur für Tests */
  fetchImpl?: typeof fetch;
  now?: Date;
}

export class SyncInProgressError extends Error {
  constructor() {
    super("Für dich läuft bereits eine Synchronisierung.");
    this.name = "SyncInProgressError";
  }
}

export class TimingNotConfiguredError extends Error {
  constructor() {
    super("Kein Timing-API-Token hinterlegt.");
    this.name = "TimingNotConfiguredError";
  }
}

export class InvalidSyncRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSyncRangeError";
  }
}

// Lock auf globalThis: Route-Handler und Scheduler (instrumentation) können
// in getrennten Bundles laufen, teilen sich aber den Prozess.
const globalForSync = globalThis as unknown as {
  __timingSyncLocks?: Set<string>;
};
const runningSyncs: Set<string> = globalForSync.__timingSyncLocks ?? new Set();
globalForSync.__timingSyncLocks = runningSyncs;

export function isSyncRunning(userId: string): boolean {
  return runningSyncs.has(userId);
}

/** Rollierendes Fenster [heute − windowDays, heute] in Berlin-Tagen. */
export function getSyncWindow(windowDays: number, now = new Date()): DateRange {
  const to = berlinTodayKey(now);
  return { from: shiftDateKey(to, -Math.max(0, windowDays)), to };
}

export function validateSyncRange(range: DateRange): DateRange {
  if (!isDateKey(range.from) || !isDateKey(range.to)) {
    throw new InvalidSyncRangeError("Ungültiges Datum (erwartet YYYY-MM-DD).");
  }
  if (range.from > range.to) {
    throw new InvalidSyncRangeError("Der Start liegt nach dem Ende.");
  }
  const days =
    (berlinDayStart(range.to).getTime() -
      berlinDayStart(range.from).getTime()) /
    86_400_000;
  if (days > MAX_SYNC_RANGE_DAYS) {
    throw new InvalidSyncRangeError(
      `Der Zeitraum darf höchstens ${MAX_SYNC_RANGE_DAYS} Tage umfassen.`,
    );
  }
  return range;
}

/** Fehlertext ohne Token, gekürzt. */
export function sanitizeSyncError(error: unknown, token?: string): string {
  let message =
    error instanceof Error ? error.message : "Unbekannter Fehler beim Sync";
  if (token) message = message.split(token).join("***");
  return message.slice(0, MAX_ERROR_LENGTH);
}

function toExistingEntry(row: {
  id: string;
  externalId: string | null;
  source: EntrySource;
  date: Date;
  startTime: Date;
  endTime: Date;
  duration: Prisma.Decimal;
  type: ExistingEntry["type"];
  description: string | null;
  title: string | null;
  notes: string | null;
  projectPath: string | null;
  billingStatus: string | null;
}): ExistingEntry {
  return {
    ...row,
    dateKey: dateKeyFromDbDate(row.date),
    duration: Number(row.duration),
  };
}

async function runSync(
  userId: string,
  integration: TimingIntegration,
  token: string,
  options: SyncOptions,
): Promise<SyncStats> {
  const startedAt = Date.now();
  const range = options.range
    ? validateSyncRange(options.range)
    : getSyncWindow(integration.syncWindowDays, options.now);

  // Erst vollständig laden – bricht ein Abschnitt ab, wird nichts geschrieben.
  const client = createTimingClient({ token, fetchImpl: options.fetchImpl });
  const roots = await getWorkRoots(userId);

  // Vor dem Abruf: neue Feiertags-Einträge in Timing gelten im selben Lauf
  // schon als verknüpft. Fehler hier brechen den Sync nicht ab.
  let holidays: HolidayPushStats | null;
  try {
    holidays = await pushHolidaysToTiming(
      userId,
      integration,
      client,
      options.now,
    );
  } catch (error) {
    holidays = {
      pending: 0,
      created: 0,
      adopted: 0,
      failed: 0,
      error: sanitizeSyncError(error, token),
    };
  }

  // Ebenso manuell angelegte Krank-Einträge (auch nachgeholte, die beim
  // Anlegen noch nicht begonnen hatten oder deren Übertragung scheiterte)
  let sick: SickPushStats | null;
  try {
    sick = await pushPendingSickEntries(
      userId,
      { ...integration, projectRoots: roots },
      client,
      options.now,
    );
  } catch (error) {
    sick = {
      pending: 0,
      created: 0,
      adopted: 0,
      failed: 0,
      error: sanitizeSyncError(error, token),
    };
  }

  // In worktime umbenannte Projekte: Timing liefert noch den alten Pfad
  const alias = await loadTimingAliases(userId);
  const raw = (await client.listTimeEntries(range)).map((entry) =>
    aliasTimingEntry(entry, alias),
  );

  // Der Sync zeichnet alles auf; was Arbeit ist, sagen die Arbeits-Wurzeln von worktime
  const {
    entries,
    personal,
    stats: filterStats,
  } = filterAndMapEntries(raw, roots);
  const incomingIds = entries.map((entry) => entry.externalId);
  // Alle IDs, die Timing im Zeitraum noch kennt (auch außerhalb der Wurzeln)
  const stillInTiming = new Set(
    raw.map((entry) => entry.self).filter((self) => typeof self === "string"),
  );

  const plan = await prisma.$transaction(
    async (tx) => {
      const rows = await tx.timeEntry.findMany({
        where: {
          userId,
          OR: [
            {
              source: {
                in: [EntrySource.TIMING_SYNC, EntrySource.FILE_IMPORT],
              },
              date: {
                gte: berlinDayStart(range.from),
                lte: berlinDayStart(range.to),
              },
            },
            ...(incomingIds.length > 0
              ? [{ externalId: { in: incomingIds } }]
              : []),
          ],
        },
        select: {
          id: true,
          externalId: true,
          source: true,
          date: true,
          startTime: true,
          endTime: true,
          duration: true,
          type: true,
          description: true,
          title: true,
          notes: true,
          projectPath: true,
          billingStatus: true,
          absenceId: true,
        },
      });

      const result = planSync(
        rows.map(({ absenceId: _absenceId, ...row }) => toExistingEntry(row)),
        entries,
        range,
        personal.map((entry) => entry.dateKey),
      );

      // In Timing gelöschte Tage einer Timewarp-Abwesenheit: als unterdrückt
      // vermerken, sonst legt der Kalender-Abgleich sie neu an. Liefert
      // Timing den Eintrag noch (nur vom Wurzel-Filter verworfen), wurde er
      // nicht gelöscht – dann bleibt der Tag offen für den Abgleich.
      const deletedIds = new Set(result.delete);
      await suppressAbsenceDays(
        tx,
        userId,
        rows.filter(
          (row) =>
            deletedIds.has(row.id) &&
            row.absenceId &&
            !(row.externalId && stillInTiming.has(row.externalId)),
        ),
      );

      const idsToDelete = [...result.delete, ...result.replaceFileImports];
      if (idsToDelete.length > 0) {
        await tx.timeEntry.deleteMany({
          where: { userId, id: { in: idsToDelete } },
        });
      }
      for (const { id, data } of result.update) {
        await tx.timeEntry.update({
          where: { id },
          data: toSyncEntryRow(data),
        });
      }
      if (result.create.length > 0) {
        await tx.timeEntry.createMany({
          data: result.create.map((entry) => ({
            userId,
            ...toSyncEntryRow(entry),
          })),
        });
      }

      // Private Einträge: alles außerhalb der Arbeits-Wurzeln. Hängt die
      // Timing-ID noch an einer Arbeitszeile, wechselte der Eintrag die
      // Tabelle (alte Sync-Zeile außerhalb des Fensters: weg) oder ist mit
      // Feiertag, Abwesenheit oder Krankmeldung verknüpft (dann nicht doppelt)
      const workWithPersonalIds = await tx.timeEntry.findMany({
        where: {
          userId,
          externalId: { in: personal.map((entry) => entry.externalId) },
        },
        select: { id: true, externalId: true, source: true, absenceId: true },
      });
      const movedWorkIds: string[] = [];
      const linkedInWork = new Set<string>();
      for (const row of workWithPersonalIds) {
        if (row.source === EntrySource.TIMING_SYNC && !row.absenceId) {
          movedWorkIds.push(row.id);
        } else if (row.externalId) {
          linkedInWork.add(row.externalId);
        }
      }
      if (movedWorkIds.length > 0) {
        await tx.timeEntry.deleteMany({
          where: { userId, id: { in: movedWorkIds } },
        });
      }
      const personalIncoming = personal.filter(
        (entry) => !linkedInWork.has(entry.externalId),
      );
      const personalIds = personalIncoming.map((entry) => entry.externalId);
      const lookupIds = [...personalIds, ...incomingIds];
      const personalRows = await tx.personalEntry.findMany({
        where: {
          userId,
          OR: [
            {
              source: EntrySource.TIMING_SYNC,
              date: {
                gte: berlinDayStart(range.from),
                lte: berlinDayStart(range.to),
              },
            },
            ...(lookupIds.length > 0
              ? [{ externalId: { in: lookupIds } }]
              : []),
          ],
        },
      });
      const personalPlan = planPersonalSync(
        personalRows.map((row) => ({
          ...row,
          dateKey: dateKeyFromDbDate(row.date),
          duration: Number(row.duration),
        })),
        personalIncoming,
        range,
        new Set(incomingIds),
      );
      if (personalPlan.delete.length > 0) {
        await tx.personalEntry.deleteMany({
          where: { userId, id: { in: personalPlan.delete } },
        });
      }
      for (const { id, data } of personalPlan.update) {
        await tx.personalEntry.update({
          where: { id },
          data: toPersonalRow(data),
        });
      }
      if (personalPlan.create.length > 0) {
        await tx.personalEntry.createMany({
          data: personalPlan.create.map((entry) => ({
            userId,
            ...toPersonalRow(entry),
          })),
        });
      }
      return {
        ...result,
        delete: [...result.delete, ...movedWorkIds],
        personal: personalPlan,
        personalKept: personalIncoming.length,
      };
    },
    { timeout: TRANSACTION_TIMEOUT_MS, maxWait: 10_000 },
  );

  return {
    from: range.from,
    to: range.to,
    trigger: options.trigger,
    fetched: filterStats.fetched,
    kept: filterStats.kept,
    skipped: filterStats.skipped,
    created: plan.create.length,
    updated: plan.update.length,
    unchanged: plan.unchanged,
    deleted: plan.delete.length,
    replacedFileImports: plan.replaceFileImports.length,
    conflicts: plan.conflicts.length,
    personal: {
      kept: plan.personalKept,
      created: plan.personal.create.length,
      updated: plan.personal.update.length,
      unchanged: plan.personal.unchanged,
      deleted: plan.personal.delete.length,
      conflicts: plan.personal.conflicts.length,
    },
    holidays,
    sick,
    durationMs: Date.now() - startedAt,
  };
}

/**
 * Synchronisiert die Timing-Einträge eines Users. Pro User läuft höchstens
 * ein Sync gleichzeitig (Button und Scheduler).
 */
export async function syncTimingForUser(
  userId: string,
  options: SyncOptions,
): Promise<SyncStats> {
  if (runningSyncs.has(userId)) throw new SyncInProgressError();
  runningSyncs.add(userId);

  let token: string | undefined;
  try {
    const integration = await prisma.timingIntegration.findUnique({
      where: { userId },
    });
    if (!integration?.apiTokenEnc) throw new TimingNotConfiguredError();

    try {
      token = decryptSecret(integration.apiTokenEnc);
      const stats = await runSync(userId, integration, token, options);

      overtimeService.invalidateCache(userId);
      await prisma.timingIntegration.update({
        where: { userId },
        data: {
          lastSyncAt: new Date(),
          lastSyncStatus: SYNC_STATUS_SUCCESS,
          lastSyncError: null,
          lastSyncStats: stats as unknown as Prisma.InputJsonValue,
        },
      });
      return stats;
    } catch (error) {
      if (error instanceof InvalidSyncRangeError) throw error;
      // lastSyncAt auch bei Fehlern setzen, sonst versucht der Scheduler es
      // bei jedem Tick erneut (z. B. mit ungültigem Token).
      await prisma.timingIntegration
        .update({
          where: { userId },
          data: {
            lastSyncAt: new Date(),
            lastSyncStatus: SYNC_STATUS_FAILED,
            lastSyncError: sanitizeSyncError(error, token),
          },
        })
        .catch(() => undefined);
      throw error;
    }
  } finally {
    runningSyncs.delete(userId);
  }
}
