// Überlappende Einträge: Hinweis beim Erfassen und die Summenregel.
// Ohne Server-Abhängigkeiten, damit testbar und im Client nutzbar.

import type { EntryKind } from "@/lib/tracking/classify";

export interface TimeRange {
  start: Date;
  end: Date;
}

/** Ein vorhandener Eintrag, mit dem ein neuer oder geänderter überlappt. */
export interface EntryOverlap {
  id: string;
  kind: EntryKind;
  start: string;
  end: string;
  title: string | null;
  projectPath: string | null;
  /** Gemeinsame Minuten mit dem neuen oder geänderten Eintrag */
  overlapMinutes: number;
}

export interface OverlapCandidate {
  id: string;
  kind: EntryKind;
  start: Date;
  end: Date;
  title: string | null;
  projectPath: string | null;
}

function sharedMs(a: TimeRange, b: TimeRange): number {
  return Math.max(
    0,
    Math.min(a.end.getTime(), b.end.getTime()) -
      Math.max(a.start.getTime(), b.start.getTime()),
  );
}

/**
 * Einträge, die sich mit range echt überschneiden (Anstoßen zählt nicht),
 * nach Beginn sortiert. Ein Bereich ohne Länge (laufender Timer) zählt als
 * Zeitpunkt: überlappend ist, was ihn einschließt.
 */
export function findOverlaps(
  range: TimeRange,
  candidates: OverlapCandidate[],
  exceptId?: string,
): EntryOverlap[] {
  const point = range.end.getTime() <= range.start.getTime();
  return candidates
    .filter((entry) => entry.id !== exceptId)
    .filter((entry) =>
      point
        ? entry.start <= range.start && entry.end > range.start
        : sharedMs(range, entry) > 0,
    )
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      start: entry.start.toISOString(),
      end: entry.end.toISOString(),
      title: entry.title,
      projectPath: entry.projectPath,
      overlapMinutes: point ? 0 : Math.round(sharedMs(range, entry) / 60_000),
    }));
}

const timeFormat = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin",
  hour: "2-digit",
  minute: "2-digit",
});

function describe(overlap: EntryOverlap): string {
  const label = overlap.title || overlap.projectPath || "ohne Titel";
  const kind = overlap.kind === "work" ? "Arbeit" : "privat";
  const from = timeFormat.format(new Date(overlap.start));
  const to = timeFormat.format(new Date(overlap.end));
  return `${from}–${to} ${label} (${kind})`;
}

/** Hinweistext für Oberfläche und MCP, oder null ohne Überlappung. */
export function overlapWarning(
  overlaps: EntryOverlap[],
  lead = "Der Eintrag überschneidet sich mit",
): string | null {
  if (overlaps.length === 0) return null;
  const shown = overlaps.slice(0, 3).map(describe).join("; ");
  const more = overlaps.length > 3 ? ` und ${overlaps.length - 3} weitere` : "";
  return `${lead} ${shown}${more}. In der Gesamtsumme zählt diese Zeit nur einmal.`;
}

/** Millisekunden, die mindestens ein Eintrag abdeckt (Vereinigung der Zeiträume). */
export function coveredMs(ranges: TimeRange[]): number {
  const sorted = ranges
    .filter((range) => range.end > range.start)
    .map((range) => [range.start.getTime(), range.end.getTime()] as const)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let current: [number, number] | null = null;
  for (const [start, end] of sorted) {
    if (current && start <= current[1]) {
      current[1] = Math.max(current[1], end);
      continue;
    }
    if (current) total += current[1] - current[0];
    current = [start, end];
  }
  if (current) total += current[1] - current[0];
  return total;
}

/** Minuten, die mehr als ein Eintrag abdeckt: Summe der Längen minus Vereinigung. */
export function doubleCountedMinutes(ranges: TimeRange[]): number {
  const spanned = ranges.reduce(
    (sum, range) =>
      sum + Math.max(0, range.end.getTime() - range.start.getTime()),
    0,
  );
  return Math.round((spanned - coveredMs(ranges)) / 60_000);
}
