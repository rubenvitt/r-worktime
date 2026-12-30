// Jahres- und Quartalsübersicht (reine Funktionen, testbar).
//
// summarizeRange ist die eine Tagesregel für Soll und Ist; der Überstunden-
// Saldo (overtime.service › calculateBalance) rechnet mit derselben Funktion,
// damit der kumulierte Verlauf zu /overtime passt:
// - Soll: Tagessoll an jedem konfigurierten Arbeitstag, außer an Feiertagen
//   (offiziell laut Feiertags-Dienst oder als HOLIDAY-Eintrag importiert).
//   Ein halber Feiertag (HOLIDAY-Eintrag über das halbe Tagessoll, z. B.
//   Heiligabend) halbiert das Soll; Abwesenheiten zählen dort höchstens für
//   die andere Hälfte (siehe holiday-share.ts).
// - Ist: WORK und OVERTIME, jeder Eintrag auf Viertelstunden gerundet.
//   Abwesenheiten sind eine Eigenschaft des Tags (RWT-24,
//   absences/day-property.ts), kein Ist: Sie mindern nur das Soll.
// - Urlaub/Krank: je Kalendertag werden die Stunden (ungerundet) summiert und
//   mindern das Soll des Tags, höchstens bis 0 – ein ganzer Tag setzt es auf
//   0, ein halber halbiert es, 3 h krank nach 5 h Arbeit lassen 5 h Soll. An
//   Feiertagen und freien Tagen also nichts. Ein Eintrag mit 0 h mindert
//   nichts (wie im Abwesenheiten-Bericht, der ihn mit 0 Tagen zählt). Der
//   Saldo ist derselbe wie mit der früheren Gutschrift bis zum Soll.
// - Unbezahlte Abwesenheit (UNPAID_LEAVE: unbezahlter Urlaub, Elternzeit,
//   Mutterschutz, Sabbatical) mindert das Soll des Tags ebenso um ihre
//   Stunden, zuerst; Urlaub/Krank am selben Tag mindert nur das verbleibende
//   Soll.
// - Überstundenabbau (OVERTIME_REDUCTION) lässt das Soll stehen und schreibt
//   nichts gut: Der Tag kostet Saldo.
// - Gezählt wird erst ab dem Erfassungsbeginn (Tag nach dem Anfangssaldo).

import { monthRange, shiftDateKey, weekdayOfKey } from "@/lib/dates";
import type { HolidayShares } from "@/lib/holiday-share";
import { absenceDayShare, hoursToAbsenceDays } from "@/lib/reports/absences";
import { classifyBillingStatus } from "@/lib/reports/billing-status";

export type ReportEntryType =
  | "WORK"
  | "OVERTIME"
  | "VACATION"
  | "SICK"
  | "HOLIDAY"
  | "OVERTIME_REDUCTION"
  | "UNPAID_LEAVE";

/** Zeiteintrag in der Form, die die Berichte brauchen. */
export interface ReportEntry {
  /** Kalendertag "YYYY-MM-DD" */
  date: string;
  /** Dauer in Dezimalstunden (ungerundet) */
  hours: number;
  type: ReportEntryType;
  /** EntrySource, z. B. TIMING_SYNC, BULK_FILL, ADJUSTMENT */
  source: string;
  billingStatus: string | null;
}

export interface WorkSchedule {
  /** 0 = Sonntag … 6 = Samstag (wie UserSettings.workDays) */
  workDays: readonly number[];
  /** Tagessoll in Stunden (Wochenstunden / Anzahl Arbeitstage) */
  dailyHours: number;
}

/** Quellen, die keine echte Arbeit abbilden. */
const SYNTHETIC_SOURCES: ReadonlySet<string> = new Set([
  "ADJUSTMENT",
  "HOLIDAY",
  "BULK_FILL",
]);

export function roundToQuarterHour(hours: number): number {
  return Math.round(hours * 4) / 4;
}

/** Alle Kalendertage von `from` bis `to` (inklusive). */
export function dateKeysBetween(from: string, to: string): string[] {
  const keys: string[] = [];
  for (let key = from; key <= to; key = shiftDateKey(key, 1)) keys.push(key);
  return keys;
}

export function isWorkEntry(entry: ReportEntry): boolean {
  return (
    (entry.type === "WORK" || entry.type === "OVERTIME") &&
    entry.source !== "ADJUSTMENT"
  );
}

/** Arbeit, die als Erfahrungswert taugt: ohne Saldo, Feiertage und Auffüllung. */
export function isRealWork(entry: ReportEntry): boolean {
  return isWorkEntry(entry) && !SYNTHETIC_SOURCES.has(entry.source);
}

/** Urlaub/Krank: Gutschrift bis zum Tagessoll. */
export function isAbsence(entry: ReportEntry): boolean {
  return entry.type === "VACATION" || entry.type === "SICK";
}

/** Unbezahlte Abwesenheit: mindert das Soll, keine Gutschrift. */
export function isUnpaidLeave(entry: ReportEntry): boolean {
  return entry.type === "UNPAID_LEAVE";
}

/** Überstundenabbau: Soll bleibt, keine Gutschrift. */
export function isOvertimeReduction(entry: ReportEntry): boolean {
  return entry.type === "OVERTIME_REDUCTION";
}

/** Jede Art freier Tag (an dem keine Arbeit erwartet wird), ohne Feiertage. */
export function isLeave(entry: ReportEntry): boolean {
  return isAbsence(entry) || isUnpaidLeave(entry) || isOvertimeReduction(entry);
}

export interface RangeSummary {
  /** Ist = Arbeit (Abwesenheiten mindern stattdessen das Soll) */
  actualHours: number;
  /** Soll nach Feiertagen und Abwesenheiten */
  targetHours: number;
  /** Stunden, um die Urlaub/Krank das Soll gemindert haben */
  absenceHours: number;
  /** WORK/OVERTIME, je Eintrag auf Viertelstunden gerundet */
  workHours: number;
  billableHours: number;
  nonBillableHours: number;
  unknownBillingHours: number;
  /** Konfigurierte Arbeitstage im Zeitraum (inkl. Feiertage/Urlaub) */
  workDays: number;
  /** Feiertage, die auf einen Arbeitstag fallen, halbe anteilig */
  holidayDays: number;
  /** Urlaubs-/Krankheitstage an Soll-Tagen, halbe Tage anteilig (wie im Abwesenheiten-Bericht) */
  absenceDays: number;
  /** Unbezahlte Tage an Arbeitstagen ohne Feiertag, halbe Tage anteilig */
  unpaidDays: number;
  /** Tage Überstundenabbau an Arbeitstagen ohne Feiertag, halbe Tage anteilig */
  overtimeReductionDays: number;
}

export function emptySummary(): RangeSummary {
  return {
    actualHours: 0,
    targetHours: 0,
    absenceHours: 0,
    workHours: 0,
    billableHours: 0,
    nonBillableHours: 0,
    unknownBillingHours: 0,
    workDays: 0,
    holidayDays: 0,
    absenceDays: 0,
    unpaidDays: 0,
    overtimeReductionDays: 0,
  };
}

export function addSummaries(a: RangeSummary, b: RangeSummary): RangeSummary {
  return {
    actualHours: a.actualHours + b.actualHours,
    targetHours: a.targetHours + b.targetHours,
    absenceHours: a.absenceHours + b.absenceHours,
    workHours: a.workHours + b.workHours,
    billableHours: a.billableHours + b.billableHours,
    nonBillableHours: a.nonBillableHours + b.nonBillableHours,
    unknownBillingHours: a.unknownBillingHours + b.unknownBillingHours,
    workDays: a.workDays + b.workDays,
    holidayDays: a.holidayDays + b.holidayDays,
    absenceDays: a.absenceDays + b.absenceDays,
    unpaidDays: a.unpaidDays + b.unpaidDays,
    overtimeReductionDays: a.overtimeReductionDays + b.overtimeReductionDays,
  };
}

export interface RangeOptions {
  from: string;
  to: string;
  schedule: WorkSchedule;
  holidays: HolidayShares;
}

/**
 * Soll eines Kalendertags: Tagessoll an Arbeitstagen, an Feiertagen um deren
 * Anteil gemindert (ganzer Feiertag 0, halber die Hälfte), sonst 0; unbezahlte Stunden des Tags mindern es (höchstens bis 0).
 */
export function dayTargetHours(
  key: string,
  schedule: WorkSchedule,
  holidays: HolidayShares,
  unpaidHours = 0,
): number {
  if (!schedule.workDays.includes(weekdayOfKey(key))) return 0;
  const base = schedule.dailyHours * (1 - (holidays.get(key) ?? 0));
  const reduction = unpaidHours > 0 ? unpaidHours : 0;
  return Math.max(0, base - reduction);
}

/** Stunden, um die Urlaub/Krank das Soll eines Tags mindern: Summe, höchstens das Soll. */
export function absenceCreditHours(
  absenceHours: number,
  targetHours: number,
): number {
  if (!(absenceHours > 0) || !(targetHours > 0)) return 0;
  return Math.min(absenceHours, targetHours);
}

/** Stunden je Abwesenheitsart eines Tags (nur Einträge mit mehr als 0 h). */
export interface LeaveHours {
  sick: number;
  vacation: number;
  unpaid: number;
  overtimeReduction: number;
}

export function emptyLeaveHours(): LeaveHours {
  return { sick: 0, vacation: 0, unpaid: 0, overtimeReduction: 0 };
}

/** Stunden eines Abwesenheitseintrags auf seine Art buchen (andere Typen: nichts). */
export function addLeaveHours(hours: LeaveHours, entry: ReportEntry): void {
  if (!(entry.hours > 0)) return;
  if (entry.type === "SICK") hours.sick += entry.hours;
  else if (entry.type === "VACATION") hours.vacation += entry.hours;
  else if (entry.type === "UNPAID_LEAVE") hours.unpaid += entry.hours;
  else if (entry.type === "OVERTIME_REDUCTION")
    hours.overtimeReduction += entry.hours;
}

/** Soll, Ist und Abrechnung für einen Zeitraum (inklusive Grenzen). */
export function summarizeRange(
  entries: readonly ReportEntry[],
  { from, to, schedule, holidays }: RangeOptions,
): RangeSummary {
  const summary = emptySummary();
  if (from > to) return summary;

  // Abwesenheiten je Tag und Typ, ungerundet: sie mindern das Tagessoll
  // (z. B. 7,8 h), Viertelstunden-Rundung ließe sonst je Tag einen Rest
  const leaveHours = new Map<string, LeaveHours>();
  for (const entry of entries) {
    if (entry.date < from || entry.date > to) continue;
    if (isLeave(entry)) {
      if (!(entry.hours > 0)) continue;
      const hours = leaveHours.get(entry.date) ?? emptyLeaveHours();
      addLeaveHours(hours, entry);
      leaveHours.set(entry.date, hours);
      continue;
    }
    if (!isWorkEntry(entry)) continue;
    const hours = roundToQuarterHour(entry.hours);
    summary.workHours += hours;
    const billingClass = classifyBillingStatus(entry.billingStatus);
    if (billingClass === "billable") summary.billableHours += hours;
    else if (billingClass === "nonBillable") summary.nonBillableHours += hours;
    else summary.unknownBillingHours += hours;
  }

  for (const key of dateKeysBetween(from, to)) {
    if (!schedule.workDays.includes(weekdayOfKey(key))) continue;
    summary.workDays++;
    const holidayShare = holidays.get(key) ?? 0;
    summary.holidayDays += holidayShare;
    // Anteil des Tags, der noch Arbeitstag ist
    const openShare = 1 - holidayShare;
    if (openShare <= 0) continue;
    const leave = leaveHours.get(key);
    const unpaidTarget = dayTargetHours(key, schedule, holidays, leave?.unpaid);
    const absence = leave
      ? absenceCreditHours(leave.sick + leave.vacation, unpaidTarget)
      : 0;
    summary.targetHours += unpaidTarget - absence;
    summary.absenceHours += absence;
    if (!leave) continue;
    summary.unpaidDays += Math.min(
      openShare,
      hoursToAbsenceDays(leave.unpaid, schedule.dailyHours),
    );
    summary.overtimeReductionDays += Math.min(
      openShare,
      hoursToAbsenceDays(leave.overtimeReduction, schedule.dailyHours),
    );
    if (absence <= 0) continue;
    summary.absenceDays += Math.min(
      openShare,
      absenceDayShare(leave.sick, leave.vacation, schedule.dailyHours),
    );
  }
  summary.actualHours += summary.workHours;
  return summary;
}

// ---------------------------------------------------------------------------
// Jahresübersicht

export type PeriodStatus = "untracked" | "closed" | "current" | "future";

export interface YearMonth extends RangeSummary {
  /** "YYYY-MM" */
  month: string;
  status: PeriodStatus;
  /** Gezählter Zeitraum; null bei unerfassten/zukünftigen Monaten */
  from: string | null;
  to: string | null;
  deltaHours: number;
  /** Saldo am Ende des gezählten Zeitraums */
  balanceHours: number | null;
}

export interface YearQuarter extends RangeSummary {
  quarter: 1 | 2 | 3 | 4;
  months: string[];
  status: PeriodStatus;
  deltaHours: number;
  balanceHours: number | null;
}

export interface YearReport {
  year: number;
  todayKey: string;
  trackingStart: string | null;
  /** Saldo zu Jahresbeginn bzw. zum Erfassungsbeginn im Jahr */
  openingBalance: number | null;
  /** Saldo am Ende des letzten gezählten Tags im Jahr */
  closingBalance: number | null;
  months: YearMonth[];
  quarters: YearQuarter[];
  totals: RangeSummary & { deltaHours: number };
}

export interface YearReportInput {
  year: number;
  todayKey: string;
  /** Einträge ab Erfassungsbeginn bis Jahresende (ohne Anfangssaldo) */
  entries: readonly ReportEntry[];
  schedule: WorkSchedule;
  /** Feiertage, die die Sollzeit mindern */
  holidays: HolidayShares;
  /** Erster gezählter Tag; null = nichts erfasst */
  trackingStart: string | null;
  /** Anfangssaldo in Stunden (0 ohne Anfangssaldo) */
  initialBalance: number;
}

function quarterStatus(statuses: PeriodStatus[]): PeriodStatus {
  if (statuses.includes("current")) return "current";
  if (statuses.every((s) => s === "untracked")) return "untracked";
  if (statuses.every((s) => s === "future")) return "future";
  if (statuses.includes("closed")) return "closed";
  return "future";
}

export function buildYearReport(input: YearReportInput): YearReport {
  const { year, todayKey, entries, schedule, holidays, trackingStart } = input;
  const yearFirst = `${year}-01-01`;
  const yearLast = `${year}-12-31`;
  const options = { schedule, holidays };

  // Saldo zu Beginn des Jahres (bzw. am Erfassungsbeginn, falls im Jahr)
  let openingBalance: number | null = null;
  if (trackingStart !== null && trackingStart <= yearLast) {
    openingBalance = input.initialBalance;
    if (trackingStart < yearFirst) {
      const before = summarizeRange(entries, {
        ...options,
        from: trackingStart,
        to: todayKey < yearFirst ? todayKey : shiftDateKey(yearFirst, -1),
      });
      openingBalance += before.actualHours - before.targetHours;
    }
  }

  let running = openingBalance;
  const months: YearMonth[] = [];
  for (let index = 0; index < 12; index++) {
    const month = `${year}-${String(index + 1).padStart(2, "0")}`;
    const { firstKey: first, lastKey: last } = monthRange(month);
    let status: PeriodStatus;
    if (first > todayKey) status = "future";
    else if (trackingStart === null || trackingStart > last)
      status = "untracked";
    else status = last <= todayKey ? "closed" : "current";

    if (
      status === "future" ||
      status === "untracked" ||
      trackingStart === null
    ) {
      months.push({
        ...emptySummary(),
        month,
        status,
        from: null,
        to: null,
        deltaHours: 0,
        balanceHours: null,
      });
      continue;
    }

    const from = trackingStart > first ? trackingStart : first;
    const to = todayKey < last ? todayKey : last;
    const summary = summarizeRange(entries, { ...options, from, to });
    const deltaHours = summary.actualHours - summary.targetHours;
    running = (running ?? 0) + deltaHours;
    months.push({
      ...summary,
      month,
      status,
      from,
      to,
      deltaHours,
      balanceHours: running,
    });
  }

  const quarters: YearQuarter[] = ([1, 2, 3, 4] as const).map((quarter) => {
    const slice = months.slice((quarter - 1) * 3, quarter * 3);
    const summary = slice.reduce<RangeSummary>(
      (acc, m) => addSummaries(acc, m),
      emptySummary(),
    );
    const counted = slice.filter((m) => m.balanceHours !== null);
    return {
      ...summary,
      quarter,
      months: slice.map((m) => m.month),
      status: quarterStatus(slice.map((m) => m.status)),
      deltaHours: summary.actualHours - summary.targetHours,
      balanceHours: counted.length
        ? (counted[counted.length - 1].balanceHours ?? null)
        : null,
    };
  });

  const totalsSummary = months.reduce<RangeSummary>(
    (acc, m) => addSummaries(acc, m),
    emptySummary(),
  );
  const countedMonths = months.filter((m) => m.balanceHours !== null);

  return {
    year,
    todayKey,
    trackingStart,
    openingBalance,
    closingBalance: countedMonths.length
      ? (countedMonths[countedMonths.length - 1].balanceHours ?? null)
      : null,
    months,
    quarters,
    totals: {
      ...totalsSummary,
      deltaHours: totalsSummary.actualHours - totalsSummary.targetHours,
    },
  };
}
