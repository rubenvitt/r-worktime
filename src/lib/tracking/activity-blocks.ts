// Aktivitätsblöcke ohne Eintrag und ein Vorschlag aus früheren Einträgen dazu.
// Reine Funktionen, testbar.

export interface BlockSpan {
  start: Date;
  end: Date;
  appName: string;
  title: string | null;
  path: string | null;
}

interface Interval {
  start: Date;
  end: Date;
}

export interface HistoryEntry {
  title: string | null;
  notes: string | null;
  projectPath: string | null;
}

export interface ActivityBlock {
  start: string;
  end: string;
  minutes: number;
  /** Meistgenutzte Apps, absteigend */
  apps: string[];
  /** Meistgesehene Fenstertitel oder Hosts, absteigend */
  labels: string[];
  /** Meistbesuchte Hosts aus URLs, absteigend (Schlüssel für Regeln) */
  hosts: string[];
  suggestion:
    | (HistoryEntry & {
        area: string | null;
        /** Schlüssel der Regel, aus der das Projekt kommt; null = aus dem Verlauf */
        rule: string | null;
      })
    | null;
  /** Claude-Sessions laut Journal, die in den Block fallen */
  journal: JournalSnippet[];
}

export interface JournalSnippet {
  start: string;
  end: string;
  title: string;
  project: string | null;
  summary: string;
}

const MINUTE = 60_000;

/** Host einer URL, sonst null. */
export function hostOf(path: string | null): string | null {
  if (!path) return null;
  try {
    return new URL(path).host || null;
  } catch {
    return null;
  }
}

/** Host einer URL oder Dateiname eines Pfads, sonst null. */
function shortPath(path: string | null): string | null {
  if (!path) return null;
  try {
    return new URL(path).host || null;
  } catch {
    return path.split("/").pop() || null;
  }
}

function topKeys(seconds: Map<string, number>, count: number): string[] {
  return [...seconds.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([key]) => key);
}

/** Zieht die belegten Intervalle von [start, end) ab. */
function subtract(block: Interval, covered: Interval[]): Interval[] {
  let pieces = [block];
  for (const cover of covered) {
    pieces = pieces.flatMap((piece) => {
      if (cover.end <= piece.start || cover.start >= piece.end) return [piece];
      const rest: Interval[] = [];
      if (cover.start > piece.start) {
        rest.push({ start: piece.start, end: cover.start });
      }
      if (cover.end < piece.end)
        rest.push({ start: cover.end, end: piece.end });
      return rest;
    });
  }
  return pieces;
}

/**
 * Fasst Aktivitäten zu Blöcken zusammen (Lücken bis gapMinutes überbrückt), zieht
 * vorhandene Einträge ab und behält Reste ab minMinutes.
 */
export function activityBlocks(
  spans: BlockSpan[],
  covered: Interval[],
  { gapMinutes = 5, minMinutes = 5 } = {},
): Omit<ActivityBlock, "suggestion" | "journal">[] {
  const sorted = [...spans].sort(
    (a, b) => a.start.getTime() - b.start.getTime(),
  );
  const merged: Interval[] = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (
      last &&
      span.start.getTime() - last.end.getTime() <= gapMinutes * MINUTE
    ) {
      if (span.end > last.end) last.end = span.end;
    } else {
      merged.push({ start: span.start, end: span.end });
    }
  }

  return merged
    .flatMap((block) => subtract(block, covered))
    .filter(
      (piece) =>
        piece.end.getTime() - piece.start.getTime() >= minMinutes * MINUTE,
    )
    .map((piece) => {
      const apps = new Map<string, number>();
      const labels = new Map<string, number>();
      const hosts = new Map<string, number>();
      for (const span of sorted) {
        const from = Math.max(span.start.getTime(), piece.start.getTime());
        const to = Math.min(span.end.getTime(), piece.end.getTime());
        if (to <= from) continue;
        const seconds = (to - from) / 1000;
        apps.set(span.appName, (apps.get(span.appName) ?? 0) + seconds);
        const label = span.title?.trim() || shortPath(span.path);
        if (label) labels.set(label, (labels.get(label) ?? 0) + seconds);
        const host = hostOf(span.path);
        if (host) hosts.set(host, (hosts.get(host) ?? 0) + seconds);
      }
      return {
        start: piece.start.toISOString(),
        end: piece.end.toISOString(),
        minutes: Math.round(
          (piece.end.getTime() - piece.start.getTime()) / MINUTE,
        ),
        apps: topKeys(apps, 3),
        labels: topKeys(labels, 3),
        hosts: topKeys(hosts, 3),
      };
    });
}

const STOPWORDS = new Set([
  "https",
  "http",
  "www",
  "com",
  "html",
  "und",
  "the",
  "mit",
  "für",
  "von",
  "and",
]);

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 3 && !STOPWORDS.has(word)),
  );
}

/**
 * Früherer Eintrag, dessen Titel, Notiz und Projekt am besten zu den Apps und Titeln
 * des Blocks passen. Seltene Wörter zählen mehr (IDF), damit „Work“ nicht alles trägt.
 * history: neueste zuerst; bei Gleichstand gewinnt der neuere.
 * shortcut: vergleicht nur mit Eintragstexten, nicht mit den Aktivitäten früherer
 * Einträge; erweitern, sobald genug Agent-Historie da ist.
 */
export function suggestFromHistory(
  block: Pick<ActivityBlock, "apps" | "labels">,
  history: HistoryEntry[],
): HistoryEntry | null {
  const wanted = tokens([...block.apps, ...block.labels].join(" "));
  if (wanted.size === 0 || history.length === 0) return null;
  const entryTokens = history.map((entry) =>
    tokens(
      [entry.title, entry.notes, entry.projectPath].filter(Boolean).join(" "),
    ),
  );
  const frequency = new Map<string, number>();
  for (const set of entryTokens) {
    for (const word of set) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }
  let best: HistoryEntry | null = null;
  let bestScore = 0;
  entryTokens.forEach((set, index) => {
    let score = 0;
    for (const word of wanted) {
      if (set.has(word)) {
        score += Math.log((history.length + 1) / (frequency.get(word) ?? 1));
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = history[index];
    }
  });
  return best;
}

/**
 * Minuten Aktivität ohne Eintrag je Tag, wie „Aktivität ohne Eintrag“ in Erfassen sie zählt.
 * Spans werden an den Tagesgrenzen geschnitten, damit nichts doppelt zählt.
 */
export function unrecordedByDay(
  spans: Interval[],
  covered: Interval[],
  days: Array<{ key: string } & Interval>,
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const day of days) {
    const clipped = spans
      .filter((span) => span.start < day.end && span.end > day.start)
      .map((span) => ({
        start: span.start < day.start ? day.start : span.start,
        end: span.end > day.end ? day.end : span.end,
        appName: "",
        title: null,
        path: null,
      }));
    result[day.key] = activityBlocks(clipped, covered).reduce(
      (sum, block) => sum + block.minutes,
      0,
    );
  }
  return result;
}

export type RuleKind = "app" | "host";

export interface RuleRef {
  kind: RuleKind;
  key: string;
  projectPath: string;
}

/**
 * Regel, deren App oder Host mehr als die Hälfte der Aktivität im Block ausmacht.
 * Hosts gehen vor Apps (ein Browser sagt wenig), sonst gewinnt der größere Anteil.
 */
export function matchRule<R extends RuleRef>(
  spans: BlockSpan[],
  block: Interval,
  rules: R[],
): R | null {
  if (rules.length === 0) return null;
  const seconds = new Map<string, number>();
  let total = 0;
  for (const span of spans) {
    const from = Math.max(span.start.getTime(), block.start.getTime());
    const to = Math.min(span.end.getTime(), block.end.getTime());
    if (to <= from) continue;
    const duration = (to - from) / 1000;
    total += duration;
    const app = `app:${span.appName}`;
    seconds.set(app, (seconds.get(app) ?? 0) + duration);
    const host = hostOf(span.path);
    if (host)
      seconds.set(
        `host:${host}`,
        (seconds.get(`host:${host}`) ?? 0) + duration,
      );
  }
  if (total === 0) return null;
  let best: R | null = null;
  let bestRank = 0;
  for (const rule of rules) {
    const share = (seconds.get(`${rule.kind}:${rule.key}`) ?? 0) / total;
    if (share <= 0.5) continue;
    const rank = share + (rule.kind === "host" ? 1 : 0);
    if (rank > bestRank) {
      bestRank = rank;
      best = rule;
    }
  }
  return best;
}
