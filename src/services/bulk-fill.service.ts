import { EntrySource, type Prisma } from "@prisma/client";
import { addDays, endOfDay, format, isWeekend, startOfDay } from "date-fns";
import { dateKeyFromDbDate, yearsOfRange } from "@/lib/dates";
import { buildHolidayShares } from "@/lib/holiday-share";
import { prisma } from "@/lib/prisma";
import { dailyTargetHours } from "@/lib/reports/absences";
import { loadOfficialHolidays } from "@/services/holiday.service";
import { getUserSettings } from "@/services/settings.service";
import { EntryType } from "@/types/database";

export interface BulkFillRequest {
  userId: string;
  startDate: Date;
  endDate: Date;
  dailyHours: number;
  startTime: string; // "09:00"
  endTime: string; // "17:00"
  description?: string;
  skipExisting: boolean;
}

export interface BulkFillResponse {
  created: number;
  skipped: number;
  skipReasons: {
    weekend: number;
    holiday: number;
    existing: number;
  };
}

type SkipReason = keyof BulkFillResponse["skipReasons"];

interface BulkFillDay {
  date: Date;
  /** Grund, den Tag auszulassen; null = auffüllen */
  skip: SkipReason | null;
  /** Halber Feiertag: nur die andere Hälfte auffüllen */
  half: boolean;
}

/**
 * Tage des Zeitraums mit der Entscheidung, ob sie aufgefüllt werden –
 * gemeinsam für Vorschau und Auffüllen. Feiertage sind die eingetragenen
 * (HOLIDAY) plus die offiziellen aus dem Feiertags-Dienst: dort ist kein Soll,
 * Auffüllen würde Überstunden erzeugen. Ohne Dienst bleiben die eingetragenen.
 */
async function planBulkFillDays(
  request: Pick<
    BulkFillRequest,
    "userId" | "startDate" | "endDate" | "skipExisting"
  >,
): Promise<BulkFillDay[]> {
  const { userId, startDate, endDate, skipExisting } = request;
  const date = { gte: startOfDay(startDate), lte: endOfDay(endDate) };

  const [settings, official, holidays, existing] = await Promise.all([
    getUserSettings(userId),
    loadOfficialHolidays(
      yearsOfRange(
        format(startDate, "yyyy-MM-dd"),
        format(endDate, "yyyy-MM-dd"),
      ),
    ),
    prisma.timeEntry.findMany({
      where: { userId, type: EntryType.HOLIDAY, date },
      select: { date: true, duration: true },
    }),
    // Der Feiertagseintrag selbst belegt die andere Hälfte nicht
    skipExisting
      ? prisma.timeEntry.findMany({
          where: { userId, type: { not: EntryType.HOLIDAY }, date },
          select: { date: true },
        })
      : [],
  ]);

  const holidayShares = buildHolidayShares({
    officialKeys: Object.keys(official.names),
    imported: holidays.map((h) => ({
      date: dateKeyFromDbDate(h.date),
      hours: Number(h.duration),
    })),
    dailyHours: dailyTargetHours(settings.weeklyWorkHours, settings.workDays),
  });
  const existingDates = new Set(existing.map((e) => dateKeyFromDbDate(e.date)));

  const days: BulkFillDay[] = [];
  for (
    let current = new Date(startDate);
    current <= endDate;
    current = addDays(current, 1)
  ) {
    const key = format(current, "yyyy-MM-dd");
    const holidayShare = holidayShares.get(key) ?? 0;
    let skip: SkipReason | null = null;
    if (isWeekend(current)) skip = "weekend";
    else if (holidayShare >= 1) skip = "holiday";
    else if (existingDates.has(key)) skip = "existing";
    days.push({ date: current, skip, half: holidayShare > 0 });
  }
  return days;
}

/** Zählt die Tage: aufgefüllt bzw. ausgelassen nach Grund. */
function summarizeDays(days: readonly BulkFillDay[]): BulkFillResponse {
  const response: BulkFillResponse = {
    created: 0,
    skipped: 0,
    skipReasons: { weekend: 0, holiday: 0, existing: 0 },
  };
  for (const { skip } of days) {
    if (skip === null) {
      response.created++;
      continue;
    }
    response.skipped++;
    response.skipReasons[skip]++;
  }
  return response;
}

export class BulkFillService {
  /**
   * Befüllt alle Arbeitstage in einem Zeitraum mit Standard-Arbeitszeiten
   * Überspringt Wochenenden, Feiertage und existierende Einträge; an halben
   * Feiertagen wird die andere Hälfte aufgefüllt
   */
  async fillWorkdays(request: BulkFillRequest): Promise<BulkFillResponse> {
    const {
      userId,
      startDate,
      endDate,
      dailyHours,
      startTime,
      endTime,
      description = "Bulk-Fill Arbeitszeit",
    } = request;

    // Validierung
    if (startDate > endDate) {
      throw new Error("Startdatum muss vor dem Enddatum liegen");
    }

    // Max 1 Jahr Zeitraum
    const daysDiff = Math.ceil(
      (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24),
    );
    if (daysDiff > 365) {
      throw new Error("Maximaler Zeitraum ist 1 Jahr");
    }

    // Validiere Zeiten
    const [startHour, startMinute] = startTime.split(":").map(Number);
    const [endHour, endMinute] = endTime.split(":").map(Number);

    if (
      startHour >= endHour ||
      (startHour === endHour && startMinute >= endMinute)
    ) {
      throw new Error("Startzeit muss vor der Endzeit liegen");
    }

    const days = await planBulkFillDays(request);

    // Erstelle Array mit allen zu erstellenden Einträgen
    const entriesToCreate: Prisma.TimeEntryCreateManyInput[] = [];
    for (const { date, skip, half } of days) {
      if (skip !== null) continue;
      // Erstelle Daten in UTC für konsistente Speicherung
      const year = date.getUTCFullYear();
      const month = date.getUTCMonth();
      const day = date.getUTCDate();

      const entryStartTime = new Date(
        Date.UTC(year, month, day, startHour, startMinute, 0, 0),
      );
      const fullMinutes = (endHour - startHour) * 60 + endMinute - startMinute;
      const minutes = half ? Math.round(fullMinutes / 2) : fullMinutes;

      entriesToCreate.push({
        userId,
        date: new Date(Date.UTC(year, month, day, 0, 0, 0, 0)),
        startTime: entryStartTime,
        endTime: new Date(entryStartTime.getTime() + minutes * 60_000),
        duration: half ? dailyHours / 2 : dailyHours,
        type: EntryType.WORK,
        description,
        source: EntrySource.BULK_FILL,
      });
    }

    // Batch-Insert mit Transaction für Atomizität
    if (entriesToCreate.length > 0) {
      try {
        await prisma.$transaction(async (tx) => {
          // Verwende createMany für bessere Performance
          await tx.timeEntry.createMany({
            data: entriesToCreate,
            skipDuplicates: true, // Falls doch Duplikate auftreten
          });
        });
      } catch (error) {
        console.error("Fehler beim Bulk-Insert:", error);
        throw new Error("Fehler beim Erstellen der Zeiteinträge");
      }
    }

    return summarizeDays(days);
  }

  /**
   * Berechnet eine Vorschau der zu erstellenden Einträge ohne sie zu speichern
   */
  async previewBulkFill(request: BulkFillRequest): Promise<BulkFillResponse> {
    return summarizeDays(await planBulkFillDays(request));
  }
}

export const bulkFillService = new BulkFillService();
