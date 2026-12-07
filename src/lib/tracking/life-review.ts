// KI-Rückblick der Lebenszeit-Woche: Eingabe aus den berechneten Zahlen und
// die Regel, wann ein gespeicherter Text noch gilt. Ohne Datenbank, damit testbar.

import type {
  GoalWeek,
  LifeWeek,
  NeglectedArea,
  PhoenixWeek,
  WeekByArea,
} from "@/lib/tracking/life-stats";

/** Erhöhen, wenn sich Prompt oder Eingabe ändern: alte Texte werden dann neu geschrieben */
export const REVIEW_VERSION = 1;

/** Die laufende Woche schreibt höchstens so oft neu, auch wenn Einträge dazukommen */
export const CURRENT_WEEK_REFRESH_MS = 3 * 3_600_000;

const hours = (minutes: number) =>
  `${(minutes / 60).toFixed(1).replace(".", ",")} h`;

export interface ReviewFacts {
  weekLabel: string;
  /** Laufende Woche: noch nicht vorbei */
  isCurrent: boolean;
  week: LifeWeek;
  /** Die Woche selbst, mit Abenden, Wochenende und Ausreißer */
  trendWeek: WeekByArea;
  neglected: NeglectedArea[];
  goals: GoalWeek[];
  phoenix: PhoenixWeek | null;
  projects: Array<{ projectPath: string | null; minutes: number }>;
  shortBlocks: number;
  blocks: number;
  unrecorded: number;
  areaName: (key: string) => string;
}

/** Die Zahlen der Woche als Text fürs Modell; derselbe Text ergibt denselben Hash. */
export function reviewInput(facts: ReviewFacts): string {
  const { week, trendWeek } = facts;
  const lines = [
    `Woche: ${facts.weekLabel}${facts.isCurrent ? " (läuft noch)" : ""}`,
    `Erfasst: ${hours(week.minutes)}, davon Arbeit ${hours(week.workMinutes)} und privat ${hours(week.personalMinutes)}`,
    `Arbeit abends (Mo–Fr ab 18 Uhr): ${hours(trendWeek.workEvening)}, am Wochenende: ${hours(trendWeek.workWeekend)}`,
    ...(trendWeek.outlier
      ? [
          `Die Woche liegt deutlich ${trendWeek.outlier === "high" ? "über" : "unter"} dem üblichen Umfang.`,
        ]
      : []),
    `Blöcke: ${facts.blocks}, davon ${facts.shortBlocks} kürzer als 30 Minuten`,
    ...(facts.unrecorded > 0
      ? [`Aktivität ohne Eintrag: ${hours(facts.unrecorded)}`]
      : []),
    "",
    '<bereiche format="Bereich | diese Woche | Schnitt der 4 Wochen davor">',
    ...week.areas.map(
      (a) =>
        `${facts.areaName(a.key)} | ${hours(a.minutes)} | ${hours(a.average)}`,
    ),
    "</bereiche>",
    "",
    '<vernachlaessigt format="Bereich | Tage ohne Zeit | sonst je Woche">',
    ...facts.neglected.map(
      (n) =>
        `${facts.areaName(n.key)} | ${n.daysSince} | ${hours(n.usualWeekly)}`,
    ),
    "</vernachlaessigt>",
    "",
    '<ziele format="Ziel | Züge diese Woche / je Woche geplant | Zeit">',
    ...facts.goals.map(
      (g) =>
        `${g.name} | ${g.done}${g.leadPerWeek !== null ? ` / ${g.leadPerWeek}` : ""} | ${g.hasProjects ? hours(g.minutes) : "–"}`,
    ),
    "</ziele>",
    ...(facts.phoenix
      ? [
          "",
          `Phönix: Feuer-Schritte ${facts.phoenix.stepsDone} von ${facts.phoenix.steps} erledigt, Flammen ${facts.phoenix.flamesDone} von ${facts.phoenix.flames} erledigt, Flammen-Zeit ${hours(facts.phoenix.flameMinutes)}`,
        ]
      : []),
    "",
    '<projekte format="Projektpfad | Zeit">',
    ...facts.projects
      .slice(0, 12)
      .map((p) => `${p.projectPath ?? "ohne Projekt"} | ${hours(p.minutes)}`),
    "</projekte>",
  ];
  return lines.join("\n");
}

export interface CachedReview {
  inputHash: string;
  updatedAt: Date;
}

/** Ob der gespeicherte Text neu geschrieben werden muss. */
export function reviewIsStale(
  cached: CachedReview | null,
  inputHash: string,
  isCurrent: boolean,
  now: Date,
): boolean {
  if (!cached) return true;
  if (cached.inputHash === inputHash) return false;
  // Die laufende Woche ändert sich mit jedem Eintrag: nicht bei jedem Aufruf neu
  return (
    !isCurrent ||
    now.getTime() - cached.updatedAt.getTime() >= CURRENT_WEEK_REFRESH_MS
  );
}
