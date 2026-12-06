import type { EntrySource, EntryType } from "@prisma/client";
import type { DateRange } from "./client";
import type { PersonalSyncData, SyncEntryData } from "./mapping";

// Reine Diff-Logik des Timing-Syncs – ohne DB, damit sie testbar bleibt.

/** Bestehender Eintrag, so weit der Sync ihn kennen muss. */
export interface ExistingEntry {
  id: string;
  externalId: string | null;
  source: EntrySource;
  dateKey: string;
  startTime: Date;
  endTime: Date;
  duration: number;
  type: EntryType;
  description: string | null;
  title: string | null;
  notes: string | null;
  projectPath: string | null;
  billingStatus: string | null;
}

export interface SyncPlan {
  create: SyncEntryData[];
  update: Array<{ id: string; data: SyncEntryData }>;
  unchanged: number;
  /** TIMING_SYNC-Einträge im Fenster, die Timing nicht mehr liefert */
  delete: string[];
  /** FILE_IMPORT-Einträge an Tagen, die der Sync übernimmt */
  replaceFileImports: string[];
  /** Eingehende IDs, die schon an einem geschützten Eintrag hängen */
  conflicts: string[];
  /**
   * Eingehende IDs, die an einem vom Timewarp-Abgleich angelegten Eintrag
   * oder an einem Feiertag hängen: verknüpft, weder Update noch Konflikt
   * noch Löschen
   */
  linked: string[];
}

const SYNC_OWNED: ReadonlySet<EntrySource> = new Set<EntrySource>([
  "TIMING_SYNC",
  "FILE_IMPORT",
]);

function inWindow(dateKey: string, window: DateRange): boolean {
  return dateKey >= window.from && dateKey <= window.to;
}

function hasChanged(existing: ExistingEntry, next: SyncEntryData): boolean {
  return (
    existing.source !== "TIMING_SYNC" ||
    existing.dateKey !== next.dateKey ||
    existing.startTime.getTime() !== next.startTime.getTime() ||
    existing.endTime.getTime() !== next.endTime.getTime() ||
    existing.duration !== next.duration ||
    existing.type !== next.type ||
    existing.description !== next.description ||
    existing.title !== next.title ||
    existing.notes !== next.notes ||
    existing.projectPath !== next.projectPath ||
    existing.billingStatus !== next.billingStatus
  );
}

/**
 * Plant den Abgleich.
 * `existing` muss enthalten: TIMING_SYNC- und FILE_IMPORT-Einträge im Fenster
 * sowie alle Einträge (jeder Quelle), deren externalId in `incoming` vorkommt.
 */
export function planSync(
  existing: ExistingEntry[],
  incoming: SyncEntryData[],
  window: DateRange,
  /** Tage, für die der Sync private Einträge liefert: auch dort gilt Timing */
  personalDates: Iterable<string> = [],
): SyncPlan {
  const plan: SyncPlan = {
    create: [],
    update: [],
    unchanged: 0,
    delete: [],
    replaceFileImports: [],
    conflicts: [],
    linked: [],
  };

  // Doppelte IDs: der letzte gewinnt
  const incomingById = new Map<string, SyncEntryData>();
  for (const entry of incoming) incomingById.set(entry.externalId, entry);

  const existingById = new Map<string, ExistingEntry>();
  for (const entry of existing) {
    if (entry.externalId) existingById.set(entry.externalId, entry);
  }

  const touchedIds = new Set<string>();
  const syncedDates = new Set<string>();
  for (const dateKey of personalDates) {
    if (inWindow(dateKey, window)) syncedDates.add(dateKey);
  }

  for (const [externalId, data] of incomingById) {
    const match = existingById.get(externalId);
    if (!match) {
      plan.create.push(data);
    } else if (match.source === "TIMEWARP" || match.source === "HOLIDAY") {
      // Den Eintrag verwalten der Timewarp-Abgleich bzw. der Feiertags-Eintrag
      plan.linked.push(externalId);
    } else if (!SYNC_OWNED.has(match.source)) {
      // Manuelle Einträge, Feiertage, Bulk-Fill, Saldo nie anfassen
      plan.conflicts.push(externalId);
      continue;
    } else {
      touchedIds.add(match.id);
      if (hasChanged(match, data)) {
        plan.update.push({ id: match.id, data });
      } else {
        plan.unchanged++;
      }
    }
    if (inWindow(data.dateKey, window)) syncedDates.add(data.dateKey);
  }

  // TIMEWARP-Einträge, die Timing nicht mehr liefert, löscht nur der
  // Timewarp-Abgleich – hier fallen sie durch (weder TIMING_SYNC noch FILE_IMPORT).
  for (const entry of existing) {
    if (touchedIds.has(entry.id) || !inWindow(entry.dateKey, window)) continue;

    if (entry.source === "TIMING_SYNC") {
      if (!entry.externalId || !incomingById.has(entry.externalId)) {
        plan.delete.push(entry.id);
      }
    } else if (
      entry.source === "FILE_IMPORT" &&
      syncedDates.has(entry.dateKey)
    ) {
      plan.replaceFileImports.push(entry.id);
    }
  }

  return plan;
}

/** Bestehender privater Eintrag, so weit der Sync ihn kennen muss. */
export interface ExistingPersonal {
  id: string;
  externalId: string | null;
  source: EntrySource;
  dateKey: string;
  startTime: Date;
  endTime: Date;
  duration: number;
  title: string | null;
  notes: string | null;
  projectPath: string | null;
}

export interface PersonalPlan {
  create: PersonalSyncData[];
  update: Array<{ id: string; data: PersonalSyncData }>;
  unchanged: number;
  /** TIMING_SYNC-Einträge im Fenster, die Timing nicht mehr als privat liefert */
  delete: string[];
  /** Eingehende IDs an Einträgen anderer Quelle (z. B. manuell): nie anfassen */
  conflicts: string[];
}

/**
 * Plant den Abgleich privater Einträge. `existing` muss enthalten:
 * TIMING_SYNC-Einträge im Fenster und alle, deren externalId eingeht.
 */
export function planPersonalSync(
  existing: ExistingPersonal[],
  incoming: PersonalSyncData[],
  window: DateRange,
  /** Timing-IDs, die jetzt als Arbeit eingehen: ihre alte private Zeile geht, egal wann */
  movedToWork: ReadonlySet<string> = new Set(),
): PersonalPlan {
  const plan: PersonalPlan = {
    create: [],
    update: [],
    unchanged: 0,
    delete: [],
    conflicts: [],
  };
  const incomingById = new Map<string, PersonalSyncData>();
  for (const entry of incoming) incomingById.set(entry.externalId, entry);
  const existingById = new Map<string, ExistingPersonal>();
  for (const entry of existing) {
    if (entry.externalId) existingById.set(entry.externalId, entry);
  }

  const touched = new Set<string>();
  for (const [externalId, data] of incomingById) {
    const match = existingById.get(externalId);
    if (!match) {
      plan.create.push(data);
    } else if (match.source !== "TIMING_SYNC") {
      plan.conflicts.push(externalId);
    } else {
      touched.add(match.id);
      const changed =
        match.dateKey !== data.dateKey ||
        match.startTime.getTime() !== data.startTime.getTime() ||
        match.endTime.getTime() !== data.endTime.getTime() ||
        match.duration !== data.duration ||
        match.title !== data.title ||
        match.notes !== data.notes ||
        match.projectPath !== data.projectPath;
      if (changed) plan.update.push({ id: match.id, data });
      else plan.unchanged++;
    }
  }

  for (const entry of existing) {
    if (
      entry.source === "TIMING_SYNC" &&
      !touched.has(entry.id) &&
      (inWindow(entry.dateKey, window) ||
        (entry.externalId !== null && movedToWork.has(entry.externalId))) &&
      !(entry.externalId && incomingById.has(entry.externalId))
    ) {
      plan.delete.push(entry.id);
    }
  }
  return plan;
}
