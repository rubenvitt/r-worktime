import { describe, expect, it } from "vitest";
import {
  CURRENT_WEEK_REFRESH_MS,
  reviewInput,
  reviewIsStale,
} from "./life-review";
import type { LifeWeek, WeekByArea } from "./life-stats";

describe("reviewIsStale", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const fresh = { inputHash: "a", updatedAt: new Date(now.getTime() - 60_000) };
  const old = {
    inputHash: "a",
    updatedAt: new Date(now.getTime() - CURRENT_WEEK_REFRESH_MS),
  };

  it("schreibt neu ohne Text oder bei geänderter Eingabe einer vergangenen Woche", () => {
    expect(reviewIsStale(null, "a", false, now)).toBe(true);
    expect(reviewIsStale(fresh, "a", false, now)).toBe(false);
    expect(reviewIsStale(fresh, "b", false, now)).toBe(true);
  });

  it("drosselt die laufende Woche", () => {
    expect(reviewIsStale(fresh, "b", true, now)).toBe(false);
    expect(reviewIsStale(old, "b", true, now)).toBe(true);
    expect(reviewIsStale(old, "a", true, now)).toBe(false);
  });
});

describe("reviewInput", () => {
  it("nennt Zahlen, Ausreißer und vernachlässigte Bereiche", () => {
    const week = {
      minutes: 600,
      workMinutes: 480,
      personalMinutes: 120,
      areas: [{ key: "arbeit", minutes: 480, average: 420 }],
    } as LifeWeek;
    const text = reviewInput({
      weekLabel: "KW 49",
      isCurrent: true,
      week,
      trendWeek: {
        workEvening: 90,
        workWeekend: 0,
        outlier: "high",
      } as WeekByArea,
      neglected: [
        {
          key: "sport",
          lastDate: "2026-11-15",
          daysSince: 21,
          usualWeekly: 60,
        },
      ],
      goals: [],
      phoenix: {
        week: "2026-W49",
        steps: 3,
        stepsDone: 2,
        flames: 2,
        flamesDone: 1,
        flameMinutes: 150,
      },
      projects: [{ projectPath: "Work ▸ Kunde", minutes: 480 }],
      blocks: 10,
      shortBlocks: 4,
      unrecorded: 0,
      areaName: (key) => ({ arbeit: "Arbeit", sport: "Sport" })[key] ?? key,
    });
    expect(text).toContain("KW 49 (läuft noch)");
    expect(text).toContain("Erfasst: 10,0 h, davon Arbeit 8,0 h");
    expect(text).toContain("abends (Mo–Fr ab 18 Uhr): 1,5 h");
    expect(text).toContain("deutlich über dem üblichen Umfang");
    expect(text).toContain("Arbeit | 8,0 h | 7,0 h");
    expect(text).toContain("Sport | 21 | 1,0 h");
    expect(text).toContain(
      "Feuer-Schritte 2 von 3 erledigt, Flammen 1 von 2 erledigt, Flammen-Zeit 2,5 h",
    );
    expect(text).not.toContain("ohne Eintrag");
  });
});
