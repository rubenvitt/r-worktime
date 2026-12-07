import { describe, expect, it } from "vitest";
import { shiftDateKey } from "@/lib/dates";
import { EntryType } from "@/types/database";
import {
  countsAsLifeTime,
  type GoalMirror,
  goalsOfWeek,
  hourSlices,
  type LifeEntry,
  lifePatterns,
  lifeWeek,
  NO_AREA,
  neglectedAreas,
  weeklyByArea,
  weeklyTotals,
} from "./life-stats";

const MONDAY = "2026-11-30";

function work(date: string, minutes: number, type = EntryType.WORK): LifeEntry {
  return {
    kind: "work",
    type,
    date,
    minutes,
    projectPath: "Work ▸ Kunde",
    source: "MANUAL",
  };
}

function personal(
  date: string,
  minutes: number,
  projectPath: string | null,
): LifeEntry {
  return {
    kind: "personal",
    type: null,
    date,
    minutes,
    projectPath,
    source: "MANUAL",
  };
}

const areaOf = (path: string | null) =>
  path?.startsWith("Work")
    ? "arbeit"
    : path?.startsWith("Laufen")
      ? "sport"
      : null;

describe("countsAsLifeTime", () => {
  it("zählt Arbeit und Privates, aber keine Abwesenheiten", () => {
    expect(countsAsLifeTime(work(MONDAY, 60))).toBe(true);
    expect(countsAsLifeTime(work(MONDAY, 60, EntryType.OVERTIME))).toBe(true);
    expect(countsAsLifeTime(work(MONDAY, 480, EntryType.VACATION))).toBe(false);
    expect(countsAsLifeTime(work(MONDAY, 480, EntryType.HOLIDAY))).toBe(false);
    expect(countsAsLifeTime(personal(MONDAY, 30, null))).toBe(true);
  });

  it("zählt den Anfangssaldo nicht, auch nicht aus Altdaten", () => {
    const saldo = work(MONDAY, 750, EntryType.OVERTIME);
    expect(countsAsLifeTime({ ...saldo, source: "ADJUSTMENT" })).toBe(false);
    expect(
      countsAsLifeTime({ ...saldo, title: "Anfangs-Überstunden-Saldo" }),
    ).toBe(false);
  });
});

describe("lifeWeek", () => {
  const entries = [
    work("2026-11-30", 480),
    work("2026-12-01", 480, EntryType.SICK),
    personal("2026-12-01", 45, "Laufen"),
    personal("2026-12-06", 30, null),
    // Vier Wochen davor: 2× Laufen à 60, einmal Arbeit 400
    personal("2026-11-02", 60, "Laufen"),
    personal("2026-11-23", 60, "Laufen"),
    work("2026-11-10", 400),
    // Zu alt und zu neu
    personal("2026-11-01", 999, "Laufen"),
    personal("2026-12-07", 999, "Laufen"),
  ];
  const week = lifeWeek(entries, areaOf, MONDAY);

  it("summiert die Woche nach Tag, Art und Bereich", () => {
    expect(week.to).toBe("2026-12-06");
    expect(week.minutes).toBe(555);
    expect(week.workMinutes).toBe(480);
    expect(week.personalMinutes).toBe(75);
    expect(week.days.map((d) => d.minutes)).toEqual([480, 45, 0, 0, 0, 0, 30]);
    expect(week.days[1].byArea).toEqual({ sport: 45 });
  });

  it("vergleicht mit dem Schnitt der vier Wochen davor", () => {
    expect(week.areas).toEqual([
      { key: "arbeit", minutes: 480, average: 100 },
      { key: "sport", minutes: 45, average: 30 },
      { key: NO_AREA, minutes: 30, average: 0 },
    ]);
  });
});

describe("weeklyTotals", () => {
  it("liefert die Wochen bis einschließlich der gewählten", () => {
    const totals = weeklyTotals(
      [personal("2026-11-24", 60, null), work("2026-12-02", 120)],
      MONDAY,
      2,
    );
    expect(totals).toEqual([
      { from: "2026-11-23", minutes: 60 },
      { from: "2026-11-30", minutes: 120 },
    ]);
  });
});

describe("goalsOfWeek", () => {
  const goal = (over: Partial<GoalMirror>): GoalMirror => ({
    id: "g",
    name: "Ziel",
    emoji: null,
    lead: null,
    leadPerWeek: null,
    state: "active",
    startsOn: null,
    endsOn: null,
    rank: null,
    projects: [],
    doneByWeek: {},
    ...over,
  });
  const entry = (date: string, minutes: number, projectPath: string) => ({
    kind: "personal" as const,
    type: null,
    date,
    minutes,
    projectPath,
    source: "MANUAL",
  });
  const areaOf = (path: string | null) =>
    path?.startsWith("Privat ▸ Sport") ? "sport" : path ? "rest" : null;

  it("zählt genaue Pfade der Woche und nimmt den Bereich mit der meisten Zeit", () => {
    const [result] = goalsOfWeek(
      [
        goal({
          projects: ["Privat ▸ Sport", "Privat ▸ Lesen", "Privat ▸ Sport"],
          doneByWeek: { "2026-W49": 2 },
          leadPerWeek: 3,
        }),
      ],
      [
        entry("2026-11-30", 60, "Privat ▸ Sport"),
        entry("2026-12-01", 20, "Privat ▸ Lesen"),
        // Unterprojekt zählt nicht, wie in Zunder
        entry("2026-12-01", 15, "Privat ▸ Sport ▸ Laufen"),
        // Vorwoche zählt nicht
        entry("2026-11-29", 99, "Privat ▸ Sport"),
      ],
      areaOf,
      MONDAY,
      "2026-W49",
    );
    expect(result).toMatchObject({
      done: 2,
      minutes: 80,
      areaKey: "sport",
      leadPerWeek: 3,
      hasProjects: true,
    });
  });

  it("zeigt aktive Ziele im Zeitraum und abgeschlossene nur mit Zügen", () => {
    const result = goalsOfWeek(
      [
        goal({ id: "später", startsOn: "2026-12-07" }),
        goal({ id: "vorbei", endsOn: "2026-11-29" }),
        goal({ id: "zu", state: "closed" }),
        goal({
          id: "zu-mit-zug",
          state: "closed",
          doneByWeek: { "2026-W49": 1 },
        }),
        goal({ id: "läuft", endsOn: "2026-11-30", rank: "a" }),
      ],
      [],
      areaOf,
      MONDAY,
      "2026-W49",
    );
    expect(result.map((g) => g.id)).toEqual(["läuft", "zu-mit-zug"]);
    expect(result[1]).toMatchObject({ areaKey: NO_AREA, hasProjects: false });
  });
});

function timed(
  start: string,
  end: string,
  overrides: Partial<LifeEntry> = {},
): LifeEntry {
  return {
    ...work(start.slice(0, 10), (Date.parse(end) - Date.parse(start)) / 60_000),
    start,
    end,
    ...overrides,
  };
}

describe("hourSlices", () => {
  it("teilt an vollen Stunden in Berliner Zeit und über Mitternacht", () => {
    // Fr 04.12.2026 22:30 bis Sa 00:30 Berlin (UTC+1)
    const slices = hourSlices(
      timed("2026-12-04T21:30:00Z", "2026-12-04T23:30:00Z"),
    );
    expect(slices).toEqual([
      { date: "2026-12-04", weekday: 4, hour: 22, minutes: 30 },
      { date: "2026-12-04", weekday: 4, hour: 23, minutes: 60 },
      { date: "2026-12-05", weekday: 5, hour: 0, minutes: 30 },
    ]);
  });

  it("rechnet in der Sommerzeit mit UTC+2", () => {
    const [slice] = hourSlices(
      timed("2026-07-01T16:00:00Z", "2026-07-01T16:45:00Z"),
    );
    expect(slice).toMatchObject({ hour: 18, minutes: 45 });
  });

  it("lässt Massen-Auffüllung und Einträge ohne Uhrzeit weg", () => {
    expect(
      hourSlices(
        timed("2026-12-01T08:00:00Z", "2026-12-01T16:00:00Z", {
          source: "BULK_FILL",
        }),
      ),
    ).toEqual([]);
    expect(hourSlices(work(MONDAY, 60))).toEqual([]);
  });
});

describe("weeklyByArea", () => {
  it("zählt Arbeit am Abend und am Wochenende getrennt", () => {
    const entries = [
      // Mo 17:00–19:30 Berlin: 1,5 h Abend
      timed("2026-11-30T16:00:00Z", "2026-11-30T18:30:00Z"),
      // Sa 10:00–12:00 Berlin
      timed("2026-12-05T09:00:00Z", "2026-12-05T11:00:00Z"),
      personal("2026-12-01", 60, "Laufen"),
    ];
    const [week] = weeklyByArea(entries, areaOf, MONDAY, 1);
    expect(week).toMatchObject({
      minutes: 330,
      workMinutes: 270,
      personalMinutes: 60,
      workEvening: 90,
      workWeekend: 120,
      byArea: { arbeit: 270, sport: 60 },
    });
  });

  it("markiert Ausreißer am Median, die laufende Woche nie", () => {
    const totals = [600, 600, 600, 600, 1200, 200, 2000];
    const entries = totals.map((m, i) =>
      work(shiftDateKey(MONDAY, (i - 6) * 7), m),
    );
    const weeks = weeklyByArea(entries, areaOf, MONDAY, 7, "2026-12-02");
    expect(weeks.map((w) => w.outlier)).toEqual([
      null,
      null,
      null,
      null,
      "high",
      "low",
      null,
    ]);
  });

  it("markiert leere Wochen vor der ersten Zeit nicht", () => {
    const entries = [600, 600, 600, 600].map((m, i) =>
      work(shiftDateKey(MONDAY, (i - 3) * 7), m),
    );
    const weeks = weeklyByArea(entries, areaOf, MONDAY, 8);
    expect(weeks.every((w) => w.outlier === null)).toBe(true);
  });

  it("weeklyTotals bleibt die Summe je Woche", () => {
    expect(
      weeklyTotals([work(MONDAY, 60), work("2026-11-23", 30)], MONDAY, 2),
    ).toEqual([
      { from: "2026-11-23", minutes: 30 },
      { from: MONDAY, minutes: 60 },
    ]);
  });
});

describe("neglectedAreas", () => {
  it("meldet Bereiche, die seit zwei Wochen keine Zeit mehr hatten", () => {
    const entries = [
      personal("2026-11-10", 120, "Laufen"),
      personal("2026-11-15", 120, "Laufen"),
      work("2026-12-03", 480),
    ];
    expect(
      neglectedAreas(
        entries,
        areaOf,
        ["sport", "arbeit", "musik"],
        "2026-12-06",
      ),
    ).toEqual([
      { key: "sport", lastDate: "2026-11-15", daysSince: 21, usualWeekly: 60 },
    ]);
  });

  it("übergeht Bereiche, die vorher kaum Zeit hatten", () => {
    expect(
      neglectedAreas(
        [personal("2026-06-01", 20, "Laufen")],
        areaOf,
        ["sport"],
        "2026-12-06",
      ),
    ).toEqual([]);
  });

  it("zählt Zeit nach dem Stichtag nicht mit", () => {
    const entries = [
      personal("2026-11-01", 120, "Laufen"),
      personal("2026-12-10", 60, "Laufen"),
    ];
    expect(
      neglectedAreas(entries, areaOf, ["sport"], "2026-12-06")[0].daysSince,
    ).toBe(35);
  });
});

describe("lifePatterns", () => {
  it("füllt die Heatmap und zählt kurze Blöcke je Woche und Zeitraum", () => {
    const entries = [
      timed("2026-11-30T08:00:00Z", "2026-11-30T08:20:00Z"),
      timed("2026-11-30T09:00:00Z", "2026-11-30T11:00:00Z"),
      timed("2026-11-23T08:00:00Z", "2026-11-23T08:10:00Z"),
      timed("2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z", {
        source: "BULK_FILL",
      }),
    ];
    const patterns = lifePatterns(entries, "2026-11-23", MONDAY);
    expect(patterns.heatmap[0][9]).toBe(30);
    expect(patterns.heatmap[0][10]).toBe(60);
    expect(patterns.heatmap[1][9]).toBe(0);
    expect(patterns.week).toEqual({
      blocks: 2,
      shortBlocks: 1,
      shortMinutes: 20,
      medianMinutes: 120,
    });
    expect(patterns.range.shortBlocks).toBe(2);
  });
});
