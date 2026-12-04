// Ordnet einen Eintrag nach seinem Projektpfad der Arbeitszeit oder der privaten Zeit zu.
// Ohne Server-Abhängigkeiten, damit testbar und im Client nutzbar.

import type { EntryType } from "@prisma/client";
import { detectEntryType } from "@/lib/schemas/timing-import";
import { matchesProjectRoot } from "@/lib/timing/project-path";

export const DEFAULT_WORK_PROJECT_ROOTS = ["Work"];

export type EntryKind = "work" | "personal";

export type Classification =
  | { kind: "work"; type: EntryType }
  | { kind: "personal" };

export function classifyProjectPath(
  projectPath: string | null | undefined,
  workRoots: string[],
): Classification {
  if (projectPath && matchesProjectRoot(projectPath, workRoots)) {
    // Urlaub/Krank/Feiertag am Pfad erkennen wie beim Timing-Import
    return { kind: "work", type: detectEntryType(projectPath) };
  }
  return { kind: "personal" };
}

/** Kompatibilität: Suche und Anzeige der Arbeitseinträge nutzen description. */
export function joinDescription(
  title: string | null | undefined,
  notes: string | null | undefined,
): string | null {
  return [title, notes].filter((part) => part?.trim()).join(" - ") || null;
}

/** Stunden mit zwei Nachkommastellen, wie die Spalte duration sie speichert. */
export function hoursBetween(start: Date, end: Date): number {
  return Number(((end.getTime() - start.getTime()) / 3_600_000).toFixed(2));
}
