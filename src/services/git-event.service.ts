// Git-Aktivität vom lokalen Agenten (Commits, Branch-Wechsel): annehmen, auflisten und
// zu Sitzungen verdichten. Nur Metadaten; Rohsignal wie die Bildschirm-Aktivität.

import { z } from "zod";
import { berlinWallClock } from "@/lib/absence-range";
import {
  berlinDateKey,
  berlinIsoString,
  isDateKey,
  shiftDateKey,
} from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { TrackingError } from "@/lib/tracking/errors";
import {
  buildSessions,
  type GitEventRow,
  SESSION_GAP_MS,
} from "@/lib/tracking/git-sessions";

export const MAX_GIT_BATCH = 500;
export const GIT_RETENTION_DAYS = 60;
const MAX_LIST = 5000;

// Wie bei der Aktivität: kürzen statt ablehnen, damit ein Ausreißer keinen Stapel kippt
const optional = (max: number) =>
  z
    .string()
    .nullish()
    .transform((value) => value?.trim().slice(0, max) || null);

// Der Agent schickt Host/Pfad; Schema und Zugangsdaten dürfen trotzdem nie in die Datenbank
const remote = z
  .string()
  .nullish()
  .transform(
    (value) =>
      value
        ?.trim()
        .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
        .replace(/^[^/]*@/, "")
        .slice(0, 300) || null,
  );

export const gitEventSchema = z.object({
  /** sha256 des Agenten aus Repo-Pfad, Art und Commit bzw. Reflog-Eintrag */
  id: z.string().regex(/^[0-9a-f]{64}$/),
  type: z.enum(["commit", "checkout", "push"]),
  occurredAt: z.iso.datetime({ offset: true }),
  repo: z.string().trim().min(1).max(200),
  repoPath: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((value) => !/^(\/|~|[a-z]:[\\/])/i.test(value), {
      message: "repoPath muss relativ sein",
    }),
  remote,
  branch: optional(300),
  ticket: optional(40),
  sha: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/)
    .nullish()
    .transform((value) => value ?? null),
  subject: optional(120),
  isMerge: z
    .boolean()
    .nullish()
    .transform((value) => value ?? false),
  project: optional(500),
});

export const gitEventBatchSchema = z.object({
  events: z.array(gitEventSchema).max(MAX_GIT_BATCH),
});

const filters = {
  /** Repo-Name oder Pfad relativ zum Git-Ordner, Groß-/Kleinschreibung egal */
  repo: z.string().trim().min(1).max(500).optional(),
  ticket: z.string().trim().min(1).max(40).optional(),
};

export const gitEventQuerySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  ...filters,
});

const dayOrInstant = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

export const gitActivitySchema = z.object({
  /** Berlin-Kalendertag (JJJJ-MM-TT, ganzer Tag) oder Zeitpunkt mit Offset */
  from: dayOrInstant,
  to: dayOrInstant,
  ...filters,
});

/** Tag: Beginn des Berliner Tages bzw. Ende (exklusiv); Zeitpunkt: er selbst. */
function instantOf(value: string, endOfDay: boolean): Date {
  if (!isDateKey(value)) return new Date(value);
  return berlinWallClock(endOfDay ? shiftDateKey(value, 1) : value, 0);
}

function rangeOf(from: string, to: string) {
  const start = instantOf(from, false);
  const end = instantOf(to, true);
  if (end <= start) throw new TrackingError("to liegt vor from", 400);
  return { start, end };
}

function sameRepo(filter: string, repo: string, repoPath: string) {
  const wanted = filter.toLowerCase();
  return repo.toLowerCase() === wanted || repoPath.toLowerCase() === wanted;
}

/**
 * Nimmt einen Stapel an (auch leer, als Lebenszeichen des Collectors). Bekannte IDs
 * werden überschrieben; Ereignisse älter als die Aufbewahrung werden gelöscht.
 */
export async function ingestGitEvents(
  userId: string,
  events: z.infer<typeof gitEventSchema>[],
  now: Date = new Date(),
) {
  const cutoff = new Date(now.getTime() - GIT_RETENTION_DAYS * 86_400_000);
  const fresh = events.filter((event) => new Date(event.occurredAt) >= cutoff);
  await prisma.$transaction([
    ...fresh.map(({ id, occurredAt, ...rest }) => {
      const data = { ...rest, occurredAt: new Date(occurredAt) };
      return prisma.gitEvent.upsert({
        where: { userId_id: { userId, id } },
        create: { userId, id, ...data },
        update: data,
      });
    }),
    prisma.gitEvent.deleteMany({
      where: { userId, occurredAt: { lt: cutoff } },
    }),
    prisma.gitCollector.upsert({
      where: { userId },
      create: { userId, lastSeenAt: now },
      update: { lastSeenAt: now },
    }),
  ]);
  return { received: events.length, upserted: fresh.length };
}

/** Rohereignisse zwischen zwei Berliner Tagen (inklusive), älteste zuerst. */
export async function listGitEvents(
  userId: string,
  query: z.infer<typeof gitEventQuerySchema>,
) {
  const { start, end } = rangeOf(query.from, query.to);
  const rows = await prisma.gitEvent.findMany({
    where: {
      userId,
      occurredAt: { gte: start, lt: end },
      ...(query.ticket && { ticket: query.ticket }),
    },
    orderBy: { occurredAt: "asc" },
  });
  const matching = rows.filter(
    (row) => !query.repo || sameRepo(query.repo, row.repo, row.repoPath),
  );
  return {
    truncated: matching.length > MAX_LIST,
    events: matching.slice(0, MAX_LIST).map((row) => ({
      id: row.id,
      type: row.type,
      occurredAt: berlinIsoString(row.occurredAt),
      repo: row.repo,
      repoPath: row.repoPath,
      remote: row.remote,
      branch: row.branch,
      ticket: row.ticket,
      sha: row.sha,
      subject: row.subject,
      isMerge: row.isMerge,
      project: row.project,
    })),
  };
}

/** Sitzungen je Berliner Tag (Tag des Beginns) plus letztes Lebenszeichen des Collectors. */
export async function gitActivity(
  userId: string,
  args: z.infer<typeof gitActivitySchema>,
) {
  const { start, end } = rangeOf(args.from, args.to);
  const [rows, collector] = await Promise.all([
    prisma.gitEvent.findMany({
      where: {
        userId,
        // Rand um die Lückenregel: Sitzungen am Rand brauchen ihre Nachbar-Ereignisse
        occurredAt: {
          gte: new Date(start.getTime() - SESSION_GAP_MS),
          lt: new Date(end.getTime() + SESSION_GAP_MS),
        },
      },
      orderBy: { occurredAt: "asc" },
    }),
    prisma.gitCollector.findUnique({
      where: { userId },
      select: { lastSeenAt: true },
    }),
  ]);
  // Erst Sitzungen bilden, dann filtern: ein Wechsel in ein anderes Ticket beendet auch die gesuchte
  const sessions = buildSessions(rows as GitEventRow[]).filter(
    (session) =>
      session.end >= start &&
      session.start < end &&
      (!args.ticket || session.ticket === args.ticket) &&
      (!args.repo || sameRepo(args.repo, session.repo, session.repoPath)),
  );
  const days = new Map<string, object[]>();
  for (const session of sessions) {
    const date = berlinDateKey(session.start);
    const list = days.get(date) ?? [];
    days.set(date, list);
    list.push({
      start: berlinIsoString(session.start),
      end: berlinIsoString(session.end),
      repo: session.repo,
      branch: session.branch,
      ticket: session.ticket,
      project: session.project,
      commits: session.commits.map(({ at, ...commit }) => ({
        at: berlinIsoString(at),
        ...commit,
      })),
    });
  }
  return {
    days: [...days].map(([date, list]) => ({ date, sessions: list })),
    collectorLastSeen: collector ? berlinIsoString(collector.lastSeenAt) : null,
  };
}
