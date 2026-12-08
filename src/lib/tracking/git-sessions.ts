// Git-Ereignisse des lokalen Agenten (Commits, Branch-Wechsel) zu Sitzungen verdichten.
// Reine Logik ohne Datenbank.

export interface GitEventRow {
  type: "commit" | "checkout" | "push";
  occurredAt: Date;
  repo: string;
  /** Pfad relativ zum Git-Ordner des Agenten; unterscheidet gleichnamige Repos */
  repoPath: string;
  /** null: unbekannt oder losgelöster HEAD */
  branch: string | null;
  ticket: string | null;
  sha: string | null;
  subject: string | null;
  isMerge: boolean;
  project: string | null;
}

export interface GitSessionCommit {
  at: Date;
  subject: string | null;
  /** auf 7 Zeichen gekürzt */
  sha: string;
  /** nur gesetzt, wenn es vom Ticket der Sitzung abweicht */
  ticket?: string;
  isMerge?: true;
}

export interface GitSession {
  start: Date;
  end: Date;
  repo: string;
  repoPath: string;
  branch: string | null;
  ticket: string | null;
  project: string | null;
  commits: GitSessionCommit[];
}

/** Längere Lücke ohne Ereignis teilt eine Sitzung. */
export const SESSION_GAP_MS = 90 * 60_000;

interface OpenSession {
  events: GitEventRow[];
  last: Date;
}

function mostFrequent(values: (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  let best: string | null = null;
  // Map behält die Reihenfolge: bei Gleichstand gewinnt das zuerst gesehene
  for (const [value, count] of counts) {
    if (best === null || count > (counts.get(best) ?? 0)) best = value;
  }
  return best;
}

function close(open: OpenSession, end: Date): GitSession {
  const [first] = open.events;
  const ticket = mostFrequent(open.events.map((event) => event.ticket));
  return {
    start: first.occurredAt,
    end,
    repo: first.repo,
    repoPath: first.repoPath,
    branch: first.branch,
    ticket,
    project: open.events.find((event) => event.project)?.project ?? null,
    commits: open.events
      .filter((event) => event.type === "commit" && event.sha)
      .map((event) => ({
        at: event.occurredAt,
        subject: event.subject,
        sha: (event.sha ?? "").slice(0, 7),
        ...(event.ticket &&
          event.ticket !== ticket && { ticket: event.ticket }),
        ...(event.isMerge && { isMerge: true as const }),
      })),
  };
}

/**
 * Ende einer Sitzung: der Wechsel auf einen anderen Branch, wenn er höchstens 90 Minuten
 * nach dem letzten Ereignis kommt, sonst der letzte Commit. Folgt auf einen Checkout
 * nichts mehr, gilt die Zeit danach als Arbeit auf dem Branch, höchstens 90 Minuten.
 */
function endOf(
  open: OpenSession,
  next: GitEventRow | undefined,
  now: Date,
): Date {
  const last = open.last.getTime();
  const limit = last + SESSION_GAP_MS;
  const nextAt = next?.occurredAt.getTime() ?? Number.POSITIVE_INFINITY;
  if (next?.type === "checkout" && nextAt <= limit) return next.occurredAt;
  if (open.events[open.events.length - 1].type !== "checkout") return open.last;
  return new Date(Math.min(limit, nextAt, Math.max(now.getTime(), last)));
}

function sessionsOfRepo(events: GitEventRow[], now: Date): GitSession[] {
  const sessions: GitSession[] = [];
  let open: OpenSession | null = null;
  for (const event of events) {
    if (
      open &&
      event.branch === open.events[0].branch &&
      event.occurredAt.getTime() - open.last.getTime() <= SESSION_GAP_MS
    ) {
      open.events.push(event);
      open.last = event.occurredAt;
      continue;
    }
    if (open) sessions.push(close(open, endOf(open, event, now)));
    // Wechsel auf einen losgelösten HEAD beendet nur, beginnt aber nichts
    open =
      event.type === "checkout" && event.branch === null
        ? null
        : { events: [event], last: event.occurredAt };
  }
  if (open) sessions.push(close(open, endOf(open, undefined, now)));
  return sessions;
}

/**
 * Sitzung = zusammenhängende Ereignisse eines Repos auf demselben Branch; mehr als
 * 90 Minuten ohne Ereignis teilen sie. Sie beginnt mit dem Checkout oder dem ersten
 * Commit, ihr Ende bestimmt endOf. Sitzungen verschiedener Repos können sich überlappen.
 */
export function buildSessions(
  events: GitEventRow[],
  now: Date = new Date(),
): GitSession[] {
  const byRepo = new Map<string, GitEventRow[]>();
  for (const event of events) {
    const list = byRepo.get(event.repoPath);
    if (list) list.push(event);
    else byRepo.set(event.repoPath, [event]);
  }
  return [...byRepo.values()]
    .flatMap((list) =>
      sessionsOfRepo(
        list.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()),
        now,
      ),
    )
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}
