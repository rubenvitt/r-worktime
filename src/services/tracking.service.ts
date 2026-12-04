// Eigene Zeiterfassung: Einträge, Timer, Projekte und Summen über Arbeit und private Zeit.
// Arbeit (Pfad unter einer Arbeits-Wurzel) landet in time_entries und zählt für Überstunden,
// alles andere in personal_entries.

import { EntrySource, type EntryType, type Prisma } from "@prisma/client";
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
    title: row.title,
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
): Promise<TrackedEntry> {
  const { start, end } = validTimes(input);
  const base = {
    userId,
    date: berlinDayStart(berlinDateKey(start)),
    startTime: start,
    endTime: end,
    duration: hoursBetween(start, end),
    title: input.title ?? null,
    notes: input.notes ?? null,
    projectPath: input.projectPath ?? null,
    source: EntrySource.MANUAL,
  };

  if (classification.kind === "personal") {
    return toTracked(await db.personalEntry.create({ data: base }), "personal");
  }

  // Wie POST /api/time-entries: kein zweiter Arbeitseintrag mit gleichem Beginn
  const duplicate = await db.timeEntry.findFirst({
    where: { userId, date: base.date, startTime: start },
    select: { id: true },
  });
  if (duplicate) {
    throw new TrackingError(
      "Es gibt schon einen Arbeitseintrag mit diesem Beginn",
      409,
    );
  }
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
    return toTracked(work, "work");
  }
  const personal = await prisma.personalEntry.findFirst({
    where: { id, userId },
  });
  if (personal) return toTracked(personal, "personal");
  throw new TrackingError("Eintrag nicht gefunden", 404);
}

export async function updateEntry(
  userId: string,
  id: string,
  patch: EntryPatch,
): Promise<TrackedEntry> {
  const current = await findOwnEntry(userId, id);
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
  const classification = classifyProjectPath(
    merged.projectPath,
    await getWorkRoots(userId),
  );

  // Löschen und neu anlegen hält die Regeln an einer Stelle; wechselt die Art
  // (Arbeit ↔ privat), geht es ohnehin nur so. Die ID ändert sich dabei.
  const updated = await prisma.$transaction(async (tx) => {
    if (current.kind === "work") {
      await tx.timeEntry.delete({ where: { id } });
    } else {
      await tx.personalEntry.delete({ where: { id } });
    }
    return insertEntry(tx, userId, merged, classification);
  });

  if (current.kind === "work" || updated.kind === "work") {
    await afterWorkChange(userId, [current.type, updated.type]);
  }
  return updated;
}

export async function deleteEntry(userId: string, id: string): Promise<void> {
  const current = await findOwnEntry(userId, id);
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

/**
 * Stoppt den laufenden Timer und legt daraus einen Eintrag an. Unter einer Minute
 * wird nichts angelegt. Schlägt das Anlegen fehl, läuft der Timer weiter.
 */
export async function stopTimer(
  userId: string,
  end = new Date(),
): Promise<{ stopped: boolean; entry: TrackedEntry | null }> {
  const timer = await prisma.runningTimer.findUnique({ where: { userId } });
  if (!timer) return { stopped: false, entry: null };

  let entry: TrackedEntry | null = null;
  if (end.getTime() - timer.startTime.getTime() >= 60_000) {
    entry = await createEntry(userId, {
      start: timer.startTime.toISOString(),
      end: end.toISOString(),
      title: timer.title,
      notes: timer.notes,
      projectPath: timer.projectPath,
    });
  }
  await prisma.runningTimer.delete({ where: { userId } });
  return { stopped: true, entry };
}

/** Startet einen Timer; ein laufender wird vorher gestoppt (wie in Timing). */
export async function startTimer(
  userId: string,
  input: TimerInput,
  now = new Date(),
): Promise<{ timer: RunningTimerView; stoppedEntry: TrackedEntry | null }> {
  const { entry } = await stopTimer(userId, now);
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
