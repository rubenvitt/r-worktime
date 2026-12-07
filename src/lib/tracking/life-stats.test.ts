import { describe, expect, it } from "vitest";
import { EntryType } from "@/types/database";
import {
  countsAsLifeTime,
  type GoalMirror,
  goalsOfWeek,
  type LifeEntry,
  lifeWeek,
  NO_AREA,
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
