// Abwesenheiten als Eigenschaft des Tags (RWT-24): Urlaub, Krankheit,
// Feiertage, Überstundenabbau und unbezahlte Abwesenheit sind kein Zeitblock.
// Die Zeilen in time_entries behalten Beginn und Ende (Timewarp, Timing-Sync,
// Backup), aber nichts wertet die Uhrzeit mehr aus: keine Überschneidung,
// keine Minuten in Summen, kein gedeckter Zeitraum für Reisen und Aktivität.
// Ihre Stunden zählen nur als Anteil des Tags und mindern das Soll
// (siehe reports/year.ts › summarizeRange). Ohne Server-Abhängigkeiten.

import type { EntryType } from "@prisma/client";

/** Eintragstypen, die eine Eigenschaft des Tags sind, kein Zeitblock */
export const DAY_PROPERTY_TYPES = [
  "VACATION",
  "SICK",
  "HOLIDAY",
  "OVERTIME_REDUCTION",
  "UNPAID_LEAVE",
] as const satisfies readonly EntryType[];

/** Eintragstypen mit echter Zeit (Beginn und Ende zählen) */
export const TIMED_ENTRY_TYPES = [
  "WORK",
  "OVERTIME",
] as const satisfies readonly EntryType[];

const DAY_PROPERTY_SET: ReadonlySet<string> = new Set(DAY_PROPERTY_TYPES);

/** Ist der Eintragstyp eine Abwesenheit des Tags (kein Zeitblock)? */
export function isDayPropertyType(
  type: string | null | undefined,
): type is (typeof DAY_PROPERTY_TYPES)[number] {
  return type != null && DAY_PROPERTY_SET.has(type);
}

/**
 * Anteil des Tags einer Abwesenheit: Stunden / Tagessoll, auf zwei Stellen,
 * höchstens 1. Ein Feiertag ohne Dauer (Altbestand) ist ein ganzer Tag wie in
 * holiday-share.ts; andere Einträge mit 0 h zählen wie im Saldo nichts.
 */
export function dayShareOf(
  type: string,
  hours: number,
  dailyHours: number,
): number {
  if (!(hours > 0)) return type === "HOLIDAY" ? 1 : 0;
  if (!(dailyHours > 0)) return 1;
  return Math.min(1, Math.round((hours / dailyHours) * 100) / 100);
}

/** Kurztext für die Oberfläche: „ganztägig“, „halber Tag“, „Teil des Tags“ oder „ohne Dauer“. */
export function dayShareLabel(share: number): string {
  if (share <= 0) return "ohne Dauer";
  if (share >= 1) return "ganztägig";
  if (share === 0.5) return "halber Tag";
  return "Teil des Tags";
}
