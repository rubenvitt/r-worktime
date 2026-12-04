import { splitProjectPath } from "@/lib/timing/project-path";
import type { EntryKind } from "@/lib/tracking/classify";

export const NO_PROJECT = "(ohne Projekt)";

export interface SummaryInput {
  kind: EntryKind;
  minutes: number;
  projectPath: string | null;
}

export interface Summary {
  totalMinutes: number;
  byKind: Record<EntryKind, number>;
  /** Erste Pfad-Ebene, z. B. "Work" oder "Ehrenamt" */
  byTopLevel: Record<string, number>;
  byProject: Record<string, number>;
}

function add(map: Record<string, number>, key: string, minutes: number) {
  map[key] = (map[key] ?? 0) + minutes;
}

export function summarizeEntries(entries: SummaryInput[]): Summary {
  const summary: Summary = {
    totalMinutes: 0,
    byKind: { work: 0, personal: 0 },
    byTopLevel: {},
    byProject: {},
  };
  for (const entry of entries) {
    const path = entry.projectPath || NO_PROJECT;
    summary.totalMinutes += entry.minutes;
    summary.byKind[entry.kind] += entry.minutes;
    add(
      summary.byTopLevel,
      splitProjectPath(path)[0] ?? NO_PROJECT,
      entry.minutes,
    );
    add(summary.byProject, path, entry.minutes);
  }
  return summary;
}
