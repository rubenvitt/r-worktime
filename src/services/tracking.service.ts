// Eigene Zeiterfassung: Einträge, Timer, Projekte und Summen über Arbeit und private Zeit.
// Arbeit (Pfad unter einer Arbeits-Wurzel) landet in time_entries und zählt für Überstunden,
// alles andere in personal_entries.

import { EntrySource, type EntryType, Prisma } from "@prisma/client";
import { z } from "zod";
import {
  DAY_PROPERTY_TYPES,
  dayShareOf,
  isDayPropertyType,
} from "@/lib/absences/day-property";
import { berlinDateKey, berlinDayStart, dateKeyFromDbDate } from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { dailyTargetHours } from "@/lib/reports/absences";
import { joinTitleChain, splitProjectPath } from "@/lib/timing/project-path";
import {
  type Classification,
  classifyProjectPath,
  type EntryKind,
  hoursBetween,
  joinDescription,
} from "@/lib/tracking/classify";
import { TrackingError } from "@/lib/tracking/errors";
import {
  type EntryOverlap,
  findOverlaps,
  overlapWarning,
} from "@/lib/tracking/overlaps";
import { summarizeEntries } from "@/lib/tracking/summary";
import { overtimeService } from "@/services/overtime.service";
import {
  getWorkRoots,
  listProjects,
  type ProjectInfo,
  setWorkRoots,
} from "@/services/project.service";
import { pushPendingSickEntriesNow } from "@/services/sick-timing.service";

export { TrackingError };

const MAX_ENTRY_HOURS = 24;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

const projectPathSchema = z
  .string()
  .max(500)
  .nullish()
  .transform((value) =>
    value ? joinTitleChain(splitProjectPath(value)) || null : null,
  );

const timestamp = z.iso.datetime({ offset: true });

export const entryFieldsSchema = z.object({
  start: timestamp,
  end: timestamp,
  title: optionalText(500),
  notes: optionalText(5000),
  projectPath: projectPathSchema,
  billingStatus: z.enum(["billable", "not_billable"]).nullish(),
});

export const entryInputSchema = entryFieldsSchema;
export const entryPatchSchema = entryFieldsSchema.partial();
export const timerInputSchema = entryFieldsSchema.pick({
  title: true,
  notes: true,
  projectPath: true,
});
export const rangeSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
});

export type EntryInput = z.infer<typeof entryInputSchema>;
export type EntryPatch = z.infer<typeof entryPatchSchema>;
export type TimerInput = z.infer<typeof timerInputSchema>;

export interface TrackedEntry {
  id: string;
  kind: EntryKind;
  /** Nur bei Arbeit: WORK, VACATION, SICK, … */
  type: EntryType | null;
  /** Berlin-Kalendertag "YYYY-MM-DD" */
  date: string;
  /** Bei Abwesenheiten (allDay) nur intern gespeichert, ohne Bedeutung */
  start: string;
  end: string;
  /** Abwesenheiten (allDay) zählen 0 Minuten: Sie mindern das Soll, buchen keine Zeit */
  minutes: number;
  /**
   * Abwesenheit als Eigenschaft des Tags (RWT-24): Urlaub, Krankheit,
   * Feiertag, Überstundenabbau, unbezahlt. Uhrzeit und Minuten zählen nicht.
   */
  allDay: boolean;
  /** Anteil des Tags bei Abwesenheiten (1 = ganzer, 0,5 = halber Tag), sonst null */
  dayShare: number | null;
  title: string | null;
  notes: string | null;
  projectPath: string | null;
  billingStatus: string | null;
  source: EntrySource;
}

/** Gespeicherter Eintrag mit Hinweis auf Überschneidungen (blockiert nicht). */
export interface SavedEntry extends TrackedEntry {
  overlaps: EntryOverlap[];
  /** Hinweistext für Oberfläche und MCP, null ohne Überschneidung */
  warning: string | null;
}

export interface RunningTimerView {
  start: string;
  minutes: number;
  title: string | null;
  notes: string | null;
  projectPath: string | null;
}

interface EntryRow {
  id: string;
  date: Date;
  startTime: Date;
  endTime: Date;
  duration: Prisma.Decimal;
  title: string | null;
  notes: string | null;
  projectPath: string | null;
  source: EntrySource;
  type?: EntryType;
  billingStatus?: string | null;
  description?: string | null;
}

function toTracked(
  row: EntryRow,
  kind: EntryKind,
  /** Tagessoll in Stunden, für den Anteil des Tags bei Abwesenheiten */
  dailyHours: number,
): TrackedEntry {
  const allDay = kind === "work" && isDayPropertyType(row.type);
  const hours = Number(row.duration);
  return {
    id: row.id,
    kind,
    type: row.type ?? null,
    date: dateKeyFromDbDate(row.date),
    start: row.startTime.toISOString(),
    end: row.endTime.toISOString(),
    minutes: allDay ? 0 : Math.round(hours * 60),
    allDay,
    dayShare:
      allDay && row.type ? dayShareOf(row.type, hours, dailyHours) : null,
    // Der Bearbeiten-Dialog leert title/notes und hält den Text nur in description
    title: row.title ?? (row.notes ? null : (row.description ?? null)),
    notes: row.notes,
    projectPath: row.projectPath,
    billingStatus: row.billingStatus ?? null,
    source: row.source,
  };
}

export { getWorkRoots, listProjects, type ProjectInfo, setWorkRoots };

function validTimes(input: { start: string; end: string }) {
  const start = new Date(input.start);
  const end = new Date(input.end);
  if (end <= start) {
    throw new TrackingError("Das Ende muss nach dem Beginn liegen", 400);
  }
  if (hoursBetween(start, end) > MAX_ENTRY_HOURS) {
    throw new TrackingError(
      `Ein Eintrag darf höchstens ${MAX_ENTRY_HOURS} Stunden lang sein`,
      400,
    );
  }
  return { start, end };
}

type Db = Prisma.TransactionClient | typeof prisma;

/** Tagessoll des Nutzers in Stunden (Fallback 8 h ohne Einstellungen). */
async function dailyHoursOf(userId: string, db: Db = prisma): Promise<number> {
  const settings = await db.userSettings.findUnique({
    where: { userId },
    select: { weeklyWorkHours: true, workDays: true },
  });
  return dailyTargetHours(
    Number(settings?.weeklyWorkHours ?? 0),
    settings?.workDays ?? [],
  );
}

async function insertEntry(
  db: Db,
  userId: string,
  input: EntryInput,
  classification: Classification,
  dailyHours: number,
  /** Gespeicherte Dauer übernehmen statt aus Beginn und Ende zu rechnen */
  keepDuration?: Prisma.Decimal,
  /** ID beim Wechsel Arbeit ↔ privat behalten */
  keepId?: string,
): Promise<TrackedEntry> {
  const { start, end } = validTimes(input);
  const base = {
    ...(keepId && { id: keepId }),
    userId,
    date: berlinDayStart(berlinDateKey(start)),
    startTime: start,
    endTime: end,
    duration: keepDuration ?? hoursBetween(start, end),
    title: input.title ?? null,
    notes: input.notes ?? null,
    projectPath: input.projectPath ?? null,
    source: EntrySource.MANUAL,
  };

  if (classification.kind === "personal") {
    return toTracked(
      await db.personalEntry.create({ data: base }),
      "personal",
      dailyHours,
    );
  }

  await assertNoDuplicateStart(db, userId, start);
  const row = await db.timeEntry.create({
    data: {
      ...base,
      type: classification.type,
      description: joinDescription(base.title, base.notes),
      billingStatus: input.billingStatus ?? null,
    },
  });
  return toTracked(row, "work", dailyHours);
}

/** Wie POST /api/time-entries: kein zweiter Arbeitseintrag mit gleichem Beginn. */
async function assertNoDuplicateStart(
  db: Db,
  userId: string,
  start: Date,
  exceptId?: string,
) {
  const duplicate = await db.timeEntry.findFirst({
    where: {
      userId,
      date: berlinDayStart(berlinDateKey(start)),
      startTime: start,
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (duplicate) {
    throw new TrackingError(
      "Es gibt schon einen Arbeitseintrag mit diesem Beginn",
      409,
    );
  }
}

/** Nach Änderungen an Arbeitseinträgen: Saldo-Cache leeren, Krankheit nach Timing. */
async function afterWorkChange(userId: string, types: (EntryType | null)[]) {
  overtimeService.invalidateCache(userId);
  if (types.includes("SICK")) await pushPendingSickEntriesNow(userId);
}

/**
 * Vorhandene Einträge (Arbeit und privat, auch importierte), die sich mit
 * start–end überschneiden. Ohne Länge (start = end) zählt der Zeitpunkt.
 * Abwesenheiten sind Eigenschaft des Tags, kein Zeitblock (RWT-24), und
 * zählen nicht als Überschneidung.
 */
export async function overlapsFor(
  userId: string,
  start: Date,
  end: Date,
  exceptId?: string,
  db: Db = prisma,
): Promise<EntryOverlap[]> {
  const point = end <= start;
  const where = {
    userId,
    ...(exceptId ? { id: { not: exceptId } } : {}),
    startTime: point ? { lte: start } : { lt: end },
    endTime: { gt: start },
  };
  const select = {
    id: true,
    startTime: true,
    endTime: true,
    title: true,
    notes: true,
    projectPath: true,
  } as const;
  const [work, personal] = await Promise.all([
    db.timeEntry.findMany({
      where: { ...where, type: { notIn: [...DAY_PROPERTY_TYPES] } },
      select: { ...select, description: true },
    }),
    db.personalEntry.findMany({ where, select }),
  ]);
  return findOverlaps({ start, end }, [
    ...work.map((row) => ({
      id: row.id,
      kind: "work" as const,
      start: row.startTime,
      end: row.endTime,
      title: row.title ?? row.description ?? null,
      projectPath: row.projectPath,
    })),
    ...personal.map((row) => ({
      id: row.id,
      kind: "personal" as const,
      start: row.startTime,
      end: row.endTime,
      title: row.title,
      projectPath: row.projectPath,
    })),
  ]);
}

/**
 * Hinweis für die älteren Eintrags-Routen: best effort, ein Fehler beim
 * Nachschauen darf das Speichern nicht scheitern lassen.
 */
export async function overlapNotice(
  userId: string,
  start: Date,
  end: Date,
  exceptId?: string,
  /** Eintragstyp des neuen oder geänderten Eintrags; Abwesenheiten prüfen nichts */
  type?: EntryType | null,
): Promise<{ overlaps: EntryOverlap[]; warning: string | null }> {
  if (isDayPropertyType(type)) return { overlaps: [], warning: null };
  try {
    const overlaps = await overlapsFor(userId, start, end, exceptId);
    return { overlaps, warning: overlapWarning(overlaps) };
  } catch (error) {
    console.error("Überschneidungen nicht geprüft:", error);
    return { overlaps: [], warning: null };
  }
}

async function withOverlaps(
  userId: string,
  entry: TrackedEntry,
): Promise<SavedEntry> {
  if (entry.allDay) return { ...entry, overlaps: [], warning: null };
  const overlaps = await overlapsFor(
    userId,
    new Date(entry.start),
    new Date(entry.end),
    entry.id,
  );
  return { ...entry, overlaps, warning: overlapWarning(overlaps) };
}

export async function createEntry(
  userId: string,
  input: EntryInput,
): Promise<SavedEntry> {
  const [roots, dailyHours] = await Promise.all([
    getWorkRoots(userId),
    dailyHoursOf(userId),
  ]);
  const classification = classifyProjectPath(input.projectPath, roots);
  const entry = await insertEntry(
    prisma,
    userId,
    input,
    classification,
    dailyHours,
  );
  if (entry.kind === "work") await afterWorkChange(userId, [entry.type]);
  return withOverlaps(userId, entry);
}

export async function listEntries(
  userId: string,
  from: string,
  to: string,
): Promise<TrackedEntry[]> {
  const where = {
    userId,
    date: { gte: berlinDayStart(from), lte: berlinDayStart(to) },
  };
  const [work, personal, dailyHours] = await Promise.all([
    prisma.timeEntry.findMany({ where }),
    prisma.personalEntry.findMany({ where }),
    dailyHoursOf(userId),
  ]);
  return [
    ...work.map((row) => toTracked(row, "work", dailyHours)),
    ...personal.map((row) => toTracked(row, "personal", dailyHours)),
  ].sort((a, b) => a.start.localeCompare(b.start));
}

async function findOwnEntry(userId: string, id: string, dailyHours: number) {
  const work = await prisma.timeEntry.findFirst({ where: { id, userId } });
  if (work) {
    // Sync, Feiertage, Auffüllen und Saldo verwalten ihre Einträge selbst
    // ebenso Krank-Einträge, die schon nach Timing gingen (externalId), und
    // Einträge aus dem Abwesenheits-Dialog (absenceId)
    if (
      work.source !== EntrySource.MANUAL ||
      work.externalId !== null ||
      work.absenceId !== null
    ) {
      throw new TrackingError(
        "Dieser Eintrag kommt aus einem Import oder Abgleich und lässt sich hier nicht ändern",
        409,
      );
    }
    return {
      entry: toTracked(work, "work", dailyHours),
      duration: work.duration,
    };
  }
  const personal = await prisma.personalEntry.findFirst({
    where: { id, userId },
  });
  if (personal) {
    if (personal.source !== EntrySource.MANUAL) {
      throw new TrackingError(
        "Dieser Eintrag kommt aus einem Import oder Abgleich und lässt sich hier nicht ändern",
        409,
      );
    }
    return {
      entry: toTracked(personal, "personal", dailyHours),
      duration: personal.duration,
    };
  }
  throw new TrackingError("Eintrag nicht gefunden", 404);
}

export async function updateEntry(
  userId: string,
  id: string,
  patch: EntryPatch,
): Promise<SavedEntry> {
  const dailyHours = await dailyHoursOf(userId);
  const { entry: current, duration } = await findOwnEntry(
    userId,
    id,
    dailyHours,
  );
  const merged: EntryInput = {
    start: patch.start ?? current.start,
    end: patch.end ?? current.end,
    title: patch.title === undefined ? current.title : patch.title,
    notes: patch.notes === undefined ? current.notes : patch.notes,
    projectPath:
      patch.projectPath === undefined ? current.projectPath : patch.projectPath,
    billingStatus:
      patch.billingStatus === undefined
        ? (current.billingStatus as EntryInput["billingStatus"])
        : patch.billingStatus,
  };
  // Neu zugeordnet wird nur, wenn sich das Projekt ändert; so bleibt ein
  // projektloser Arbeitseintrag Arbeit, wenn nur die Notiz korrigiert wird
  const classification: Classification =
    patch.projectPath !== undefined
      ? classifyProjectPath(merged.projectPath, await getWorkRoots(userId))
      : current.kind === "work" && current.type
        ? { kind: "work", type: current.type }
        : { kind: "personal" };
  // Unveränderte Zeiten behalten die gespeicherte Dauer (z. B. nach Pausenabzug)
  const timesChanged = patch.start !== undefined || patch.end !== undefined;
  const times = timesChanged ? validTimes(merged) : null;

  const updated = await prisma.$transaction(async (tx) => {
    if (classification.kind !== current.kind) {
      // Art wechselt (Arbeit ↔ privat): in der anderen Tabelle neu anlegen,
      // mit derselben ID wie beim Umsortieren (applyMoves), damit ein Restore
      // den Eintrag wiedererkennt
      if (current.kind === "work") {
        await tx.timeEntry.delete({ where: { id } });
      } else {
        await tx.personalEntry.delete({ where: { id } });
      }
      return insertEntry(
        tx,
        userId,
        merged,
        classification,
        dailyHours,
        times ? undefined : duration,
        id,
      );
    }

    const data = {
      ...(times && {
        date: berlinDayStart(berlinDateKey(times.start)),
        startTime: times.start,
        endTime: times.end,
        duration: hoursBetween(times.start, times.end),
      }),
      title: merged.title ?? null,
      notes: merged.notes ?? null,
      projectPath: merged.projectPath ?? null,
    };
    if (classification.kind === "personal") {
      return toTracked(
        await tx.personalEntry.update({ where: { id }, data }),
        "personal",
        dailyHours,
      );
    }
    if (times) await assertNoDuplicateStart(tx, userId, times.start, id);
    const row = await tx.timeEntry.update({
      where: { id },
      data: {
        ...data,
        type: classification.type,
        billingStatus: merged.billingStatus ?? null,
        ...((patch.title !== undefined || patch.notes !== undefined) && {
          description: joinDescription(merged.title, merged.notes),
        }),
      },
    });
    return toTracked(row, "work", dailyHours);
  });

  if (current.kind === "work" || updated.kind === "work") {
    await afterWorkChange(userId, [current.type, updated.type]);
  }
  return withOverlaps(userId, updated);
}

export async function deleteEntry(userId: string, id: string): Promise<void> {
  const { entry: current } = await findOwnEntry(
    userId,
    id,
    await dailyHoursOf(userId),
  );
  if (current.kind === "work") {
    await prisma.timeEntry.delete({ where: { id } });
    await afterWorkChange(userId, [current.type]);
  } else {
    await prisma.personalEntry.delete({ where: { id } });
  }
}

function toTimerView(
  timer: {
    startTime: Date;
    title: string | null;
    notes: string | null;
    projectPath: string | null;
  },
  now: Date,
): RunningTimerView {
  return {
    start: timer.startTime.toISOString(),
    minutes: Math.max(
      0,
      Math.round((now.getTime() - timer.startTime.getTime()) / 60_000),
    ),
    title: timer.title,
    notes: timer.notes,
    projectPath: timer.projectPath,
  };
}

export async function getTimer(
  userId: string,
  now = new Date(),
): Promise<RunningTimerView | null> {
  const timer = await prisma.runningTimer.findUnique({ where: { userId } });
  return timer ? toTimerView(timer, now) : null;
}

export const timerStopSchema = z.object({
  /** Abweichendes Ende, z. B. für einen vergessenen Timer */
  end: timestamp.optional(),
  /** Timer verwerfen, ohne einen Eintrag anzulegen */
  discard: z.boolean().optional(),
});

/**
 * Stoppt den laufenden Timer und legt daraus einen Eintrag an. Unter einer Minute
 * oder mit discard wird nichts angelegt. Schlägt das Anlegen fehl (etwa über
 * 24 Stunden), läuft der Timer weiter: dann mit end oder discard erneut stoppen.
 */
export async function stopTimer(
  userId: string,
  options: z.infer<typeof timerStopSchema> = {},
  now = new Date(),
): Promise<{ stopped: boolean; entry: SavedEntry | null }> {
  const [roots, dailyHours] = await Promise.all([
    getWorkRoots(userId),
    dailyHoursOf(userId),
  ]);
  const result = await prisma.$transaction(async (tx) => {
    const timer = await tx.runningTimer.findUnique({ where: { userId } });
    if (!timer) return null;
    // Das Löschen sperrt die Zeile: Ein paralleler Stopp wartet und findet
    // danach nichts mehr, so entsteht kein doppelter Eintrag
    const { count } = await tx.runningTimer.deleteMany({
      where: { userId, startTime: timer.startTime },
    });
    if (count === 0) return null;

    const end = options.end ? new Date(options.end) : now;
    if (options.discard || end.getTime() - timer.startTime.getTime() < 60_000) {
      return { entry: null };
    }
    const input: EntryInput = {
      start: timer.startTime.toISOString(),
      end: end.toISOString(),
      title: timer.title,
      notes: timer.notes,
      projectPath: timer.projectPath,
    };
    const classification = classifyProjectPath(input.projectPath, roots);
    return {
      entry: await insertEntry(tx, userId, input, classification, dailyHours),
    };
  });

  if (!result) return { stopped: false, entry: null };
  if (result.entry?.kind === "work") {
    await afterWorkChange(userId, [result.entry.type]);
  }
  return {
    stopped: true,
    entry: result.entry ? await withOverlaps(userId, result.entry) : null,
  };
}

/** Startet einen Timer; ein laufender wird vorher gestoppt (wie in Timing). */
export async function startTimer(
  userId: string,
  input: TimerInput,
  now = new Date(),
): Promise<{
  timer: RunningTimerView;
  stoppedEntry: SavedEntry | null;
  /** Einträge, die den Startzeitpunkt schon abdecken */
  overlaps: EntryOverlap[];
  warning: string | null;
}> {
  const { entry } = await stopTimer(userId, {}, now);
  try {
    const timer = await prisma.runningTimer.create({
      data: {
        userId,
        startTime: now,
        title: input.title ?? null,
        notes: input.notes ?? null,
        projectPath: input.projectPath ?? null,
      },
    });
    const overlaps = await overlapsFor(userId, now, now);
    return {
      timer: toTimerView(timer, now),
      stoppedEntry: entry,
      overlaps,
      warning: overlapWarning(overlaps, "Der Timer läuft parallel zu"),
    };
  } catch (error) {
    // Paralleler Start hat gewonnen
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new TrackingError("Es läuft schon ein Timer", 409);
    }
    throw error;
  }
}

export async function summarize(userId: string, from: string, to: string) {
  return summarizeEntries(await listEntries(userId, from, to));
}
