// Feiertage als Anteil des Tags: 1 = ganzer, 0,5 = halber Feiertag (z. B.
// Heiligabend und Silvester mit vier Stunden). Ein Feiertag mindert das Soll
// um seinen Anteil; die andere Hälfte ist ein normaler halber Arbeitstag.

import { hoursToAbsenceDays } from "@/lib/reports/absences";

/** Datum → Anteil des Tags (½ oder 1); kein Eintrag = kein Feiertag */
export type HolidayShares = ReadonlyMap<string, number>;

export interface HolidaySharesInput {
  /** Offizielle Feiertage: immer ganze Tage */
  officialKeys: Iterable<string>;
  /** HOLIDAY-Einträge mit ihrer Dauer in Stunden */
  imported: readonly { date: string; hours: number }[];
  /** Tagessoll in Stunden */
  dailyHours: number;
}

/**
 * Anteil je Feiertag. Eingetragene Feiertage zählen nach der Summe ihrer
 * Stunden, gerundet wie Abwesenheiten auf halbe Tage. Ohne Dauer (0 h,
 * Altbestand) gelten sie als ganzer Tag.
 */
export function buildHolidayShares(
  input: HolidaySharesInput,
): Map<string, number> {
  const hoursByDate = new Map<string, number>();
  for (const { date, hours } of input.imported) {
    hoursByDate.set(date, (hoursByDate.get(date) ?? 0) + hours);
  }
  const shares = new Map<string, number>();
  for (const [date, hours] of hoursByDate) {
    shares.set(date, hoursToAbsenceDays(hours, input.dailyHours) || 1);
  }
  for (const key of input.officialKeys) shares.set(key, 1);
  return shares;
}
