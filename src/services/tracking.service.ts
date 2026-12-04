// Eigene Zeiterfassung: Einträge, Timer, Projekte und Summen über Arbeit und private Zeit.
// Arbeit (Pfad unter einer Arbeits-Wurzel) landet in time_entries und zählt für Überstunden,
// alles andere in personal_entries.

import { EntrySource, type EntryType, Prisma } from "@prisma/client";
import { z } from "zod";
import { berlinDateKey, berlinDayStart, dateKeyFromDbDate } from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { joinTitleChain, splitProjectPath } from "@/lib/timing/project-path";
import {
  type Classification,
  classifyProjectPath,
  DEFAULT_WORK_PROJECT_ROOTS,
  type EntryKind,
  hoursBetween,
  joinDescription,
} from "@/lib/tracking/classify";
import { summarizeEntries } from "@/lib/tracking/summary";
import { overtimeService } from "@/services/overtime.service";
import { pushPendingSickEntriesNow } from "@/services/sick-timing.service";

export class TrackingError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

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
  start: string;
  end: string;
  minutes: number;
  title: string | null;
  notes: string | null;
  projectPath: string | null;
  billingStatus: string | null;
  source: EntrySource;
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

function toTracked(row: EntryRow, kind: EntryKind): TrackedEntry {
  return {
    id: row.id,
    kind,
    type: row.type ?? null,
    date: dateKeyFromDbDate(row.date),
    start: row.startTime.toISOString(),
    end: row.endTime.toISOString(),
    minutes: Math.round(Number(row.duration) * 60),
    // Der Bearbeiten-Dialog leert title/notes und hält den Text nur in description
    title: row.title ?? (row.notes ? null : (row.description ?? null)),
    notes: row.notes,
    projectPath: row.projectPath,
    billingStatus: row.billingStatus ?? null,
    source: row.source,
  };
}

export async function getWorkRoots(userId: string): Promise<string[]> {
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { workProjectRoots: true },
  });
  return settings?.workProjectRoots?.length
    ? settings.workProjectRoots
    : DEFAULT_WORK_PROJECT_ROOTS;
}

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

async function insertEntry(
  db: Db,
  userId: string,
  input: EntryInput,
  classification: Classification,
  /** Gespeicherte Dauer übernehmen statt aus Beginn und Ende zu rechnen */
  keepDuration?: Prisma.Decimal,
): Promise<TrackedEntry> {
  const { start, end } = validTimes(input);
  const base = {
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
    return toTracked(await db.personalEntry.create({ data: base }), "personal");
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
  return toTracked(row, "work");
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

export async function createEntry(
  userId: string,
  input: EntryInput,
): Promise<TrackedEntry> {
  const classification = classifyProjectPath(
    input.projectPath,
    await getWorkRoots(userId),
  );
  const entry = await insertEntry(prisma, userId, input, classification);
  if (entry.kind === "work") await afterWorkChange(userId, [entry.type]);
  return entry;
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
  const [work, personal] = await Promise.all([
    prisma.timeEntry.findMany({ where }),
    prisma.personalEntry.findMany({ where }),
  ]);
  return [
    ...work.map((row) => toTracked(row, "work")),
    ...personal.map((row) => toTracked(row, "personal")),
  ].sort((a, b) => a.start.localeCompare(b.start));
}

async function findOwnEntry(userId: string, id: string) {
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
    return { entry: toTracked(work, "work"), duration: work.duration };
  }
  const personal = await prisma.personalEntry.findFirst({
    where: { id, userId },
  });
  if (personal) {
    return {
      entry: toTracked(personal, "personal"),
      duration: personal.duration,
    };
  }
  throw new TrackingError("Eintrag nicht gefunden", 404);
}

export async function updateEntry(
  userId: string,
  id: string,
  patch: EntryPatch,
): Promise<TrackedEntry> {
  const { entry: current, duration } = await findOwnEntry(userId, id);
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
      // Art wechselt (Arbeit ↔ privat): neu anlegen, die ID ändert sich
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
        times ? undefined : duration,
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
    return toTracked(row, "work");
  });

  if (current.kind === "work" || updated.kind === "work") {
    await afterWorkChange(userId, [current.type, updated.type]);
  }
  return updated;
}

export async function deleteEntry(userId: string, id: string): Promise<void> {
  const { entry: current } = await findOwnEntry(userId, id);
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
): Promise<{ stopped: boolean; entry: TrackedEntry | null }> {
  const roots = await getWorkRoots(userId);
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
    return { entry: await insertEntry(tx, userId, input, classification) };
  });

  if (!result) return { stopped: false, entry: null };
  if (result.entry?.kind === "work") {
    await afterWorkChange(userId, [result.entry.type]);
  }
  return { stopped: true, entry: result.entry };
}

/** Startet einen Timer; ein laufender wird vorher gestoppt (wie in Timing). */
export async function startTimer(
  userId: string,
  input: TimerInput,
  now = new Date(),
): Promise<{ timer: RunningTimerView; stoppedEntry: TrackedEntry | null }> {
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
    return { timer: toTimerView(timer, now), stoppedEntry: entry };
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

export interface ProjectInfo {
  path: string;
  kind: EntryKind;
}

/** Alle bekannten Projektpfade (aus Einträgen beider Arten) plus die Arbeits-Wurzeln. */
export async function listProjects(userId: string): Promise<ProjectInfo[]> {
  const where = { userId, projectPath: { not: null } };
  const [roots, work, personal] = await Promise.all([
    getWorkRoots(userId),
    prisma.timeEntry.findMany({
      where,
      select: { projectPath: true },
      distinct: ["projectPath"],
    }),
    prisma.personalEntry.findMany({
      where,
      select: { projectPath: true },
      distinct: ["projectPath"],
    }),
  ]);
  const paths = new Set<string>(roots);
  for (const row of [...work, ...personal]) {
    if (row.projectPath) paths.add(row.projectPath);
  }
  return [...paths]
    .sort((a, b) => a.localeCompare(b, "de"))
    .map((path) => ({ path, kind: classifyProjectPath(path, roots).kind }));
}

export async function summarize(userId: string, from: string, to: string) {
  return summarizeEntries(await listEntries(userId, from, to));
}

export async function setWorkRoots(
  userId: string,
  roots: string[],
): Promise<string[]> {
  const cleaned = [
    ...new Set(roots.map((root) => joinTitleChain(splitProjectPath(root)))),
  ].filter(Boolean);
  if (cleaned.length === 0) {
    throw new TrackingError("Mindestens eine Arbeits-Wurzel angeben", 400);
  }
  await prisma.userSettings.upsert({
    where: { userId },
    update: { workProjectRoots: cleaned },
    create: { userId, workProjectRoots: cleaned },
  });
  return cleaned;
}
