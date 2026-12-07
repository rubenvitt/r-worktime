import type { EntrySource } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  absencesFromBackup,
  captureRulesFromBackup,
  keepMissingSyncFields,
  lifeAreasFromBackup,
  personalEntriesFromBackup,
  projectsFromBackup,
  type RestoredAbsence,
  resolveRestoreSource,
  restoreAbsenceId,
  settingsFromBackup,
  travelDaysFromBackup,
} from "@/lib/backup-restore";
import { berlinDayStart } from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { overtimeService } from "@/services/overtime.service";
import { applyWorkRoots, ensureProjects } from "@/services/project.service";
import { EntryType } from "@/types/database";

interface BackupStatistics {
  totalEntries: number;
  dateRange: {
    start: string;
    end: string;
  };
  totalWorkHours: number;
}

interface UserProfile {
  id: string;
  email: string;
  name?: string;
}

// Rohdaten aus dem Backup; alte Backups enthalten entfernte Felder,
// settingsFromBackup übernimmt nur die bekannten.
type BackupSettings = Record<string, unknown>;

interface BackupData {
  backupInfo: {
    version: string;
    format: string;
    created: string;
    userId: string;
    statistics?: BackupStatistics;
  };
  userData: {
    profile: UserProfile;
    settings?: BackupSettings;
    entries: Array<{
      id?: string;
      date: string;
      startTime: string;
      endTime: string;
      duration: string;
      type: EntryType;
      description?: string | null;
      title?: string | null;
      notes?: string | null;
      projectPath?: string | null;
      externalId?: string | null;
      source?: EntrySource | null;
      billingStatus?: string | null;
      /** Verknüpfte Abwesenheit (ID im Backup); fehlt in älteren Backups */
      absenceId?: string | null;
      createdAt?: string;
      updatedAt?: string;
    }>;
    /** Reisetag-Festlegungen; fehlt in älteren Backups */
    travelDays?: Array<{ date: string; isTravel: boolean }>;
    /** Abwesenheiten; fehlt in älteren Backups */
    absences?: unknown[];
    /** Projektbaum; fehlt in älteren Backups */
    projects?: unknown[];
    /** Lebensbereiche; fehlt in älteren Backups */
    lifeAreas?: unknown[];
    /** Regeln für Vorschläge; fehlt in älteren Backups */
    captureRules?: unknown[];
    /** Private Zeit; fehlt in älteren Backups */
    personalEntries?: unknown[];
  };
}

/** Abwesenheit liegt (teilweise) im gewählten Zeitraum */
function absenceInRange(
  absence: RestoredAbsence,
  dateRange: { from?: string; to?: string } | undefined,
): boolean {
  if (
    dateRange?.to &&
    berlinDayStart(absence.startDate) > new Date(dateRange.to)
  )
    return false;
  if (
    dateRange?.from &&
    berlinDayStart(absence.endDate) < new Date(dateRange.from)
  )
    return false;
  return true;
}

// POST - Restore backup
export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const {
      backupData,
      options = {},
    }: {
      backupData: BackupData;
      options: {
        replaceExisting?: boolean;
        restoreSettings?: boolean;
        dateRange?: { from?: string; to?: string };
      };
    } = body;

    // Validate backup format
    if (backupData.backupInfo?.format !== "r-worktime-backup") {
      return NextResponse.json(
        { error: "Invalid backup format" },
        { status: 400 },
      );
    }

    if (!backupData.userData || !Array.isArray(backupData.userData.entries)) {
      return NextResponse.json(
        { error: "Invalid backup data structure" },
        { status: 400 },
      );
    }

    const {
      replaceExisting = false,
      restoreSettings = false,
      dateRange,
    } = options;
    const results = {
      entriesProcessed: 0,
      entriesCreated: 0,
      entriesUpdated: 0,
      entriesSkipped: 0,
      settingsRestored: false,
      travelDaysRestored: 0,
      travelDaysSkipped: 0,
      absencesRestored: 0,
      absencesSkipped: 0,
      projectsRestored: 0,
      projectsSkipped: 0,
      lifeAreasRestored: 0,
      captureRulesRestored: 0,
      personalEntriesCreated: 0,
      personalEntriesUpdated: 0,
      personalEntriesSkipped: 0,
      errors: [] as string[],
    };
    // null = Backup ohne Reisetage (älteres Format) → nichts anfassen
    const travelDays = travelDaysFromBackup(backupData.userData);
    // null = Backup ohne Abwesenheiten (älteres Format) → nichts anfassen
    const absences = absencesFromBackup(backupData.userData);
    // null = Backup ohne Projekte bzw. private Zeit (älteres Format) → nichts anfassen
    const projects = projectsFromBackup(backupData.userData);
    const lifeAreas = lifeAreasFromBackup(backupData.userData);
    const captureRules = captureRulesFromBackup(backupData.userData);
    const personalEntries = personalEntriesFromBackup(backupData.userData);

    // Start transaction
    await prisma.$transaction(async (tx) => {
      // Ersetzen löscht die Einstellungen; ältere Backups ohne Kontext behalten den bisherigen
      const previousContext = (
        await tx.userSettings.findUnique({
          where: { userId: session.user.id },
          select: { agentContext: true },
        })
      )?.agentContext;
      // Ohne „Einstellungen wiederherstellen“ bleiben die aktuellen Arbeits-Wurzeln
      const previousRoots = restoreSettings
        ? []
        : (
            await tx.project.findMany({
              where: { userId: session.user.id, work: true },
              select: { path: true },
            })
          ).map((project) => project.path);
      // Ersetzen löscht die Projekte; ältere Backups ohne Bereiche sollen
      // die bisherigen Zuordnungen dabei nicht verlieren
      const previousAreas = new Map(
        (
          await tx.project.findMany({
            where: { userId: session.user.id, areaId: { not: null } },
            select: { path: true, areaId: true },
          })
        ).map((project) => [project.path, project.areaId]),
      );
      // Projekte löschen nimmt ihre Regeln mit; ohne Regeln im Backup die bisherigen wiederherstellen
      const previousRules = (
        await tx.captureRule.findMany({
          where: { userId: session.user.id },
          include: { project: { select: { path: true } } },
        })
      ).map((rule) => ({
        kind: rule.kind,
        key: rule.key,
        projectPath: rule.project.path,
      }));

      // Clear existing data if requested
      if (replaceExisting) {
        await tx.timeEntry.deleteMany({
          where: { userId: session.user.id },
        });

        // Abwesenheiten nur ersetzen, wenn das Backup welche mitbringt
        if (absences !== null) {
          await tx.absence.deleteMany({
            where: { userId: session.user.id },
          });
        }

        if (personalEntries !== null) {
          await tx.personalEntry.deleteMany({
            where: { userId: session.user.id },
          });
        }

        if (projects !== null) {
          await tx.project.deleteMany({
            where: { userId: session.user.id },
          });
        }

        // Festlegungen nur ersetzen, wenn das Backup welche mitbringt
        if (travelDays !== null) {
          await tx.travelDay.deleteMany({
            where: { userId: session.user.id },
          });
        }

        if (restoreSettings && backupData.userData.settings) {
          await tx.userSettings.deleteMany({
            where: { userId: session.user.id },
          });
        }
      }

      // Restore settings
      if (restoreSettings && backupData.userData.settings) {
        try {
          const settings = settingsFromBackup(backupData.userData.settings);
          settings.agentContext ??= previousContext;
          await tx.userSettings.upsert({
            where: { userId: session.user.id },
            create: { userId: session.user.id, ...settings },
            update: settings,
          });
          // Arbeit steht seit dem Projekt-Modell an den Projekten
          await applyWorkRoots(tx, session.user.id, settings.workProjectRoots);
          results.settingsRestored = true;
        } catch (error) {
          results.errors.push(`Failed to restore settings: ${error}`);
        }
      }

      // Bereiche vor den Projekten: alte IDs → neue. Aus Zunder über
      // zunderAreaId, lokale über den Namen; nichts wird gelöscht, Zunder
      // schickt seine Liste ohnehin neu.
      const restoredAreaIds = new Map<string, string>();
      for (const area of lifeAreas ?? []) {
        try {
          const data = {
            name: area.name,
            color: area.color,
            sort: area.sort,
            archivedAt: area.archivedAt ? new Date(area.archivedAt) : null,
          };
          const existing = await tx.lifeArea.findFirst({
            where: {
              userId: session.user.id,
              ...(area.zunderAreaId
                ? { zunderAreaId: area.zunderAreaId }
                : { zunderAreaId: null, name: area.name }),
            },
            select: { id: true },
          });
          const saved = existing
            ? await tx.lifeArea.update({
                where: { id: existing.id },
                data,
                select: { id: true },
              })
            : await tx.lifeArea.create({
                data: {
                  ...data,
                  userId: session.user.id,
                  zunderAreaId: area.zunderAreaId,
                },
                select: { id: true },
              });
          restoredAreaIds.set(area.id, saved.id);
          results.lifeAreasRestored++;
        } catch (error) {
          results.errors.push(`Failed to restore life area: ${error}`);
        }
      }

      // Projekte nach den Settings, damit ihre Arbeit-Flags gelten. Abgleich
      // über den Pfad; ensureProjects legt Pfade samt Eltern an, die Backup-IDs
      // bleiben außen vor.
      if (projects?.length) {
        try {
          await ensureProjects(
            tx,
            session.user.id,
            projects.map((project) => project.path),
          );
          for (const project of projects) {
            await tx.project.update({
              where: {
                userId_path: { userId: session.user.id, path: project.path },
              },
              data: {
                name: project.name,
                color: project.color,
                ...(restoreSettings ? { work: project.work } : {}),
                archivedAt: project.archivedAt
                  ? new Date(project.archivedAt)
                  : null,
                timingPaths: project.timingPaths,
                // Älteres Backup ohne Bereiche: bisherige Zuordnung behalten
                areaId:
                  project.areaId === undefined
                    ? (previousAreas.get(project.path) ?? null)
                    : project.areaId
                      ? (restoredAreaIds.get(project.areaId) ?? null)
                      : null,
              },
            });
            results.projectsRestored++;
          }
        } catch (error) {
          results.projectsSkipped = projects.length - results.projectsRestored;
          results.errors.push(`Failed to restore projects: ${error}`);
        }
      }
      // Regeln nach den Projekten: Abgleich über den Pfad, Schlüssel bleibt eindeutig
      for (const rule of captureRules ?? previousRules) {
        try {
          await ensureProjects(tx, session.user.id, [rule.projectPath]);
          const project = await tx.project.findUniqueOrThrow({
            where: {
              userId_path: { userId: session.user.id, path: rule.projectPath },
            },
            select: { id: true },
          });
          await tx.captureRule.upsert({
            where: {
              userId_kind_key: {
                userId: session.user.id,
                kind: rule.kind,
                key: rule.key,
              },
            },
            create: {
              userId: session.user.id,
              kind: rule.kind,
              key: rule.key,
              projectId: project.id,
            },
            update: { projectId: project.id },
          });
          if (captureRules) results.captureRulesRestored++;
        } catch (error) {
          results.errors.push(`Failed to restore capture rule: ${error}`);
        }
      }
      // Ersetzen hat die Projekte samt Arbeit-Flags gelöscht – auch bei leerer Liste
      if (replaceExisting && projects !== null && previousRoots.length > 0) {
        await applyWorkRoots(tx, session.user.id, previousRoots);
      }

      // Abwesenheiten vor den Einträgen: die neuen IDs ersetzen die alten
      // absenceId-Verweise. Timewarp-Abwesenheiten über ihre UID abgleichen,
      // manuelle über Art und Zeitraum, damit ein zweiter Restore nichts
      // verdoppelt.
      const restoredAbsenceIds = new Map<string, string>();
      for (const absence of absences ?? []) {
        if (!absenceInRange(absence, dateRange)) {
          results.absencesSkipped++;
          continue;
        }
        try {
          const data = {
            userId: session.user.id,
            source: absence.source,
            externalUid: absence.externalUid,
            kind: absence.kind,
            rawType: absence.rawType,
            startDate: berlinDayStart(absence.startDate),
            endDate: berlinDayStart(absence.endDate),
            halfDay: absence.halfDay,
            status: absence.status,
            sequence: absence.sequence,
            lastSeenAt: absence.lastSeenAt
              ? new Date(absence.lastSeenAt)
              : null,
            suppressedDates: absence.suppressedDates,
          };
          const existing = absence.externalUid
            ? await tx.absence.findUnique({
                where: {
                  userId_externalUid: {
                    userId: session.user.id,
                    externalUid: absence.externalUid,
                  },
                },
                select: { id: true },
              })
            : await tx.absence.findFirst({
                where: {
                  userId: session.user.id,
                  source: absence.source,
                  externalUid: null,
                  kind: absence.kind,
                  startDate: data.startDate,
                  endDate: data.endDate,
                  halfDay: absence.halfDay,
                },
                select: { id: true },
              });
          const saved = existing
            ? await tx.absence.update({
                where: { id: existing.id },
                data,
                select: { id: true },
              })
            : await tx.absence.create({ data, select: { id: true } });
          restoredAbsenceIds.set(absence.id, saved.id);
          results.absencesRestored++;
        } catch (error) {
          results.absencesSkipped++;
          results.errors.push(`Failed to restore absence: ${error}`);
        }
      }

      // Restore entries
      for (const entry of backupData.userData.entries) {
        try {
          results.entriesProcessed++;

          // Validate entry data
          if (
            !entry.date ||
            !entry.startTime ||
            !entry.endTime ||
            !entry.duration ||
            !entry.type
          ) {
            results.entriesSkipped++;
            results.errors.push(`Invalid entry data: missing required fields`);
            continue;
          }

          // Validate entry type
          if (!Object.values(EntryType).includes(entry.type)) {
            results.entriesSkipped++;
            results.errors.push(`Invalid entry type: ${entry.type}`);
            continue;
          }

          // Date range filter
          const entryDate = new Date(entry.date);
          if (dateRange) {
            if (dateRange.from && entryDate < new Date(dateRange.from)) {
              results.entriesSkipped++;
              continue;
            }
            if (dateRange.to && entryDate > new Date(dateRange.to)) {
              results.entriesSkipped++;
              continue;
            }
          }

          // Ältere Backups kennen source noch nicht → Regeln der Migration
          const source = resolveRestoreSource(entry);
          const externalId = entry.externalId || null;

          const entryData = {
            userId: session.user.id,
            date: new Date(entry.date),
            startTime: new Date(entry.startTime),
            endTime: new Date(entry.endTime),
            duration: parseFloat(entry.duration),
            type: entry.type,
            description: entry.description || null,
            title: entry.title || null,
            notes: entry.notes || null,
            projectPath: entry.projectPath || null,
            externalId,
            source,
            billingStatus: entry.billingStatus || null,
            // undefined (älteres Backup) lässt eine vorhandene Verknüpfung stehen
            absenceId: restoreAbsenceId(entry, restoredAbsenceIds),
          };

          // Neu angelegt: ursprüngliches Anlegedatum behalten – sonst gälten
          // alte Krank-Einträge als neu und gingen nach Timing (sickSince)
          const backupCreatedAt = entry.createdAt
            ? new Date(entry.createdAt)
            : null;
          const createData =
            backupCreatedAt && !Number.isNaN(backupCreatedAt.getTime())
              ? { ...entryData, createdAt: backupCreatedAt }
              : entryData;

          // Seit dem Backup in die private Zeit gewandert (gleiche ID oder
          // externe ID) → aktueller Stand gilt
          const identity = [
            ...(entry.id ? [{ id: entry.id }] : []),
            ...(externalId ? [{ externalId }] : []),
          ];
          if (
            identity.length > 0 &&
            (await tx.personalEntry.findFirst({
              where: { userId: session.user.id, OR: identity },
              select: { id: true },
            }))
          ) {
            results.entriesSkipped++;
            continue;
          }

          // Gleiche externe ID → vorhandenen Eintrag aktualisieren (Unique-Key)
          const existingByExternalId = externalId
            ? await tx.timeEntry.findUnique({
                where: {
                  userId_externalId: { userId: session.user.id, externalId },
                },
              })
            : null;

          if (existingByExternalId) {
            await tx.timeEntry.update({
              where: { id: existingByExternalId.id },
              data: entryData,
            });
            results.entriesUpdated++;
          } else if (replaceExisting || !entry.id) {
            // Create new entry
            await tx.timeEntry.create({
              data: createData,
            });
            results.entriesCreated++;
          } else {
            // Try to find existing entry
            const existingEntry = await tx.timeEntry.findFirst({
              where: {
                userId: session.user.id,
                date: entryData.date,
                startTime: entryData.startTime,
              },
            });

            if (existingEntry) {
              await tx.timeEntry.update({
                where: { id: existingEntry.id },
                data: keepMissingSyncFields(entryData, entry, existingEntry),
              });
              results.entriesUpdated++;
            } else {
              await tx.timeEntry.create({
                data: createData,
              });
              results.entriesCreated++;
            }
          }
        } catch (error) {
          results.entriesSkipped++;
          results.errors.push(`Failed to process entry: ${error}`);
        }
      }

      // Private Zeit: über ID oder externe ID abgleichen, sonst anlegen
      for (const entry of personalEntries ?? []) {
        const date = berlinDayStart(entry.date);
        if (
          (dateRange?.from && date < new Date(dateRange.from)) ||
          (dateRange?.to && date > new Date(dateRange.to))
        ) {
          results.personalEntriesSkipped++;
          continue;
        }
        try {
          const data = {
            userId: session.user.id,
            date,
            startTime: new Date(entry.startTime),
            endTime: new Date(entry.endTime),
            duration: entry.duration,
            title: entry.title,
            notes: entry.notes,
            projectPath: entry.projectPath,
            externalId: entry.externalId,
            source: entry.source,
          };
          // Identität: externe ID, sonst die ID aus dem Backup. Private Einträge
          // dürfen gleich beginnen, ein Feldvergleich würde sie zusammenlegen.
          const identity = [
            ...(entry.id ? [{ id: entry.id }] : []),
            ...(entry.externalId ? [{ externalId: entry.externalId }] : []),
          ];
          // Seit dem Backup zur Arbeit gewandert → aktueller Stand gilt
          if (
            identity.length > 0 &&
            (await tx.timeEntry.findFirst({
              where: { userId: session.user.id, OR: identity },
              select: { id: true },
            }))
          ) {
            results.personalEntriesSkipped++;
            continue;
          }
          const existing =
            identity.length > 0
              ? await tx.personalEntry.findFirst({
                  where: { userId: session.user.id, OR: identity },
                  select: { id: true },
                })
              : null;
          // Backup-ID behalten, damit ein zweiter Restore denselben Eintrag
          // trifft – außer sie ist anderweitig vergeben (z. B. anderes Konto).
          // shortcut: dann neue ID ohne Zuordnung, ein wiederholter Restore in
          // dieses Konto legt solche Einträge (ohne externe ID) erneut an.
          const idTaken =
            !existing &&
            entry.id !== null &&
            (await tx.personalEntry.findUnique({
              where: { id: entry.id },
              select: { id: true },
            })) !== null;
          if (existing) {
            await tx.personalEntry.update({ where: { id: existing.id }, data });
            results.personalEntriesUpdated++;
          } else {
            await tx.personalEntry.create({
              data: entry.id && !idTaken ? { ...data, id: entry.id } : data,
            });
            results.personalEntriesCreated++;
          }
        } catch (error) {
          results.personalEntriesSkipped++;
          results.errors.push(`Failed to restore personal entry: ${error}`);
        }
      }

      // Reisetag-Festlegungen (Upsert je Tag, Zeitraumfilter wie bei Einträgen)
      for (const day of travelDays ?? []) {
        const date = berlinDayStart(day.date);
        if (
          (dateRange?.from && date < new Date(dateRange.from)) ||
          (dateRange?.to && date > new Date(dateRange.to))
        ) {
          results.travelDaysSkipped++;
          continue;
        }
        try {
          await tx.travelDay.upsert({
            where: { userId_date: { userId: session.user.id, date } },
            create: { userId: session.user.id, date, isTravel: day.isTravel },
            update: { isTravel: day.isTravel },
          });
          results.travelDaysRestored++;
        } catch (error) {
          results.travelDaysSkipped++;
          results.errors.push(`Failed to restore travel day: ${error}`);
        }
      }
    });

    // Invalidiere Overtime Cache nach Backup Restore
    overtimeService.invalidateCache(session.user.id);

    return NextResponse.json({
      success: true,
      message: "Backup restored successfully",
      results,
    });
  } catch (error) {
    console.error("Error restoring backup:", error);
    return NextResponse.json(
      { error: "Failed to restore backup" },
      { status: 500 },
    );
  }
}

// PUT - Preview restore (dry run)
export async function PUT(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { backupData }: { backupData: BackupData } = body;

    // Validate backup format
    if (backupData.backupInfo?.format !== "r-worktime-backup") {
      return NextResponse.json(
        { error: "Invalid backup format" },
        { status: 400 },
      );
    }

    if (!backupData.userData || !Array.isArray(backupData.userData.entries)) {
      return NextResponse.json(
        { error: "Invalid backup data structure" },
        { status: 400 },
      );
    }

    // Analyze backup contents
    const entries = backupData.userData.entries;
    const validEntries = entries.filter(
      (entry) =>
        entry.date &&
        entry.startTime &&
        entry.endTime &&
        entry.duration &&
        entry.type &&
        Object.values(EntryType).includes(entry.type),
    );

    const dateRange =
      validEntries.length > 0
        ? {
            from: validEntries.reduce(
              (min, entry) => (entry.date < min ? entry.date : min),
              validEntries[0].date,
            ),
            to: validEntries.reduce(
              (max, entry) => (entry.date > max ? entry.date : max),
              validEntries[0].date,
            ),
          }
        : null;

    const entryTypes = validEntries.reduce(
      (acc, entry) => {
        acc[entry.type] = (acc[entry.type] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>,
    );

    return NextResponse.json({
      backupInfo: backupData.backupInfo,
      preview: {
        totalEntries: entries.length,
        validEntries: validEntries.length,
        invalidEntries: entries.length - validEntries.length,
        hasSettings: !!backupData.userData.settings,
        travelDays: travelDaysFromBackup(backupData.userData)?.length ?? 0,
        absences: absencesFromBackup(backupData.userData)?.length ?? 0,
        projects: projectsFromBackup(backupData.userData)?.length ?? 0,
        lifeAreas: lifeAreasFromBackup(backupData.userData)?.length ?? 0,
        personalEntries:
          personalEntriesFromBackup(backupData.userData)?.length ?? 0,
        dateRange,
        entryTypes,
        warnings:
          entries.length !== validEntries.length
            ? [
                `${entries.length - validEntries.length} entries have invalid data and will be skipped`,
              ]
            : [],
      },
    });
  } catch (error) {
    console.error("Error previewing backup:", error);
    return NextResponse.json(
      { error: "Failed to preview backup" },
      { status: 500 },
    );
  }
}
