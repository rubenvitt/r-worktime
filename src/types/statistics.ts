import type { EntryType } from "./database";

export interface OvertimeBalance {
  userId: string;
  balance: number; // In Stunden
  period?: {
    startDate: Date;
    endDate: Date;
  };
  details?: {
    actualHours: number;
    targetHours: number;
    overtimeHours: number;
  };
  lastUpdated: Date;
}

export interface WeeklyStatistics {
  userId: string;
  year: number;
  week: number;
  totalHours: number;
  targetHours: number;
  overtimeHours: number;
  dailyBreakdown: DailyStatistics[];
  entryTypes: {
    work: number;
    vacation: number;
    sick: number;
    holiday: number;
  };
}

export interface DailyStatistics {
  date: Date;
  actualHours: number;
  targetHours: number;
  overtimeHours: number;
  entryType: EntryType;
}

export interface MonthlyStatistics {
  userId: string;
  year: number;
  month: number;
  totalHours: number;
  targetHours: number;
  overtimeHours: number;
  weeklyBreakdown: WeeklyStatistics[];
  /** Arbeitsstunden mit abrechenbarem Status (offen, abgerechnet, bezahlt) */
  billableHours: number;
  /** Arbeitsstunden mit Status „nicht abrechenbar“ */
  nonBillableHours: number;
  /** Arbeitsstunden ohne oder mit unbekanntem Status */
  unknownHours: number;
}

export interface CacheEntry<T> {
  data: T;
  timestamp: number;
  ttl: number;
}

export interface OvertimeCalculationParams {
  userId: string;
  startDate?: Date;
  endDate?: Date;
  includeDetails?: boolean;
}

export interface StatisticsApiResponse<T> {
  data: T;
  metadata?: {
    cached: boolean;
    cacheAge?: number;
    calculatedAt: Date;
  };
}

// Week View Types
export interface WeekData {
  year: number;
  week: number;
  weekStartDate: Date;
  weekEndDate: Date;
  days: DayData[];
  summary: WeekSummary;
  /** Feiertags-Dienst nicht erreichbar: nur importierte Feiertage mindern das Soll */
  holidayServiceUnavailable: boolean;
}

export interface DayData {
  date: Date;
  dayOfWeek: string;
  entries: TimeEntryData[];
  /** Arbeit (WORK/OVERTIME) */
  totalHours: number;
  /** Stunden, um die Urlaub/Krank das Soll mindern (höchstens das Soll ohne sie) */
  absenceHours: number;
  /** Soll nach Feiertagen und Abwesenheiten */
  targetHours: number;
  /** Arbeit − Soll */
  difference: number;
  isWeekend: boolean;
  /** Feiertag (offiziell oder importiert), mindert das Soll; imported = HOLIDAY-Eintrag vorhanden */
  holiday: { name: string; imported: boolean } | null;
}

export interface TimeEntryData {
  id: string;
  startTime: Date;
  endTime: Date;
  duration: number;
  type: EntryType;
  description: string | null;
  /** Abwesenheit als Eigenschaft des Tags (RWT-24): Uhrzeit zählt nicht */
  allDay: boolean;
  /** Anteil des Tags bei Abwesenheiten (1, 0,5 …), sonst null */
  dayShare: number | null;
}

export interface WeekSummary {
  totalWorkHours: number;
  /** Stunden, um die Urlaub/Krank das Soll der Woche mindern */
  absenceHours: number;
  targetHours: number;
  weekBalance: number;
  cumulativeBalance: number;
}

export interface WeekDataResponse {
  data: WeekData;
  metadata: {
    year: number;
    week: number;
    calculatedAt: Date;
  };
}
