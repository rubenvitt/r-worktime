import { NO_AREA } from "@/lib/tracking/life-stats";
import type { LifeAreaInfo } from "@/services/life-area.service";

export function lifeWeekHref({ year, week }: { year: number; week: number }) {
  return `/life/${year}/${week}`;
}

export function areaHref(key: string, day: string) {
  return `/life/areas/${encodeURIComponent(key)}?date=${day}`;
}

/** Erfassen für einen Tag, mit der Liste „Aktivität ohne Eintrag“ */
export function trackHref(day: string) {
  return `/track?date=${day}`;
}

/** Name eines Bereichs; NO_AREA und gelöschte Bereiche bekommen einen festen Text. */
export function areaLabel(key: string, areas: LifeAreaInfo[]): string {
  if (key === NO_AREA) return "Ohne Bereich";
  return areas.find((a) => a.id === key)?.name ?? "Unbekannter Bereich";
}

/** Breite eines Balkens in Prozent, gedeckelt auf 100 */
export const pct = (value: number, max: number) =>
  `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%`;
