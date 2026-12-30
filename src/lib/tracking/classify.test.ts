import { describe, expect, it } from "vitest";
import { classifyProjectPath, hoursBetween, joinDescription } from "./classify";
import { summarizeEntries } from "./summary";

describe("classifyProjectPath", () => {
  const roots = ["Work"];

  it("ordnet Pfade unter einer Arbeits-Wurzel der Arbeit zu", () => {
    expect(classifyProjectPath("Work ▸ Kunde A", roots)).toEqual({
      kind: "work",
      type: "WORK",
    });
    expect(classifyProjectPath("Work ▸ Firma ▸ Urlaub", roots)).toEqual({
      kind: "work",
      type: "VACATION",
    });
  });

  it("vergleicht segmentweise und behandelt alles andere als privat", () => {
    expect(classifyProjectPath("Workshop", roots).kind).toBe("personal");
    expect(classifyProjectPath("Ehrenamt ▸ Verein", roots).kind).toBe(
      "personal",
    );
    expect(classifyProjectPath(null, roots).kind).toBe("personal");
  });
});

describe("Hilfen", () => {
  it("verbindet Titel und Notiz wie der Timing-Import", () => {
    expect(joinDescription("Titel", "Notiz")).toBe("Titel - Notiz");
    expect(joinDescription(null, " ")).toBeNull();
  });

  it("rechnet Stunden auf zwei Stellen", () => {
    expect(
      hoursBetween(
        new Date("2026-01-05T08:00:00Z"),
        new Date("2026-01-05T09:20:00Z"),
      ),
    ).toBe(1.33);
  });
});

describe("summarizeEntries", () => {
  it("summiert nach Art, oberster Ebene und Projekt", () => {
    const summary = summarizeEntries([
      { kind: "work", minutes: 90, projectPath: "Work ▸ A" },
      { kind: "work", minutes: 30, projectPath: "Work ▸ B" },
      { kind: "personal", minutes: 60, projectPath: "Ehrenamt ▸ Verein" },
      { kind: "personal", minutes: 15, projectPath: null },
    ]);
    expect(summary.totalMinutes).toBe(195);
    expect(summary.byKind).toEqual({ work: 120, personal: 75 });
    expect(summary.byTopLevel).toEqual({
      Work: 120,
      Ehrenamt: 60,
      "(ohne Projekt)": 15,
    });
    expect(summary.byProject["Work ▸ A"]).toBe(90);
  });

  it("zählt Überschneidungen in der Gesamtsumme nur einmal (RWT-21)", () => {
    // Flamme 15:06–17:02 parallel zu Arbeit 14:45–16:30 (07.12.2026)
    const summary = summarizeEntries([
      {
        kind: "work",
        minutes: 105,
        projectPath: "Work ▸ SEW",
        start: "2026-12-07T13:45:00Z",
        end: "2026-12-07T15:30:00Z",
      },
      {
        kind: "personal",
        minutes: 116,
        projectPath: "Personal ▸ Flammen",
        start: "2026-12-07T14:06:00Z",
        end: "2026-12-07T16:02:00Z",
      },
    ]);
    expect(summary.overlapMinutes).toBe(84);
    expect(summary.totalMinutes).toBe(137);
    // Arbeit, privat und Projekte behalten ihre vollen Minuten
    expect(summary.byKind).toEqual({ work: 105, personal: 116 });
    expect(summary.byProject["Personal ▸ Flammen"]).toBe(116);
  });

  it("führt Abwesenheiten getrennt, ohne Minuten und ohne Überschneidung (RWT-24)", () => {
    // Urlaub 08:00–16:00 (Timewarp) und Ehrenamt 12:00–14:45 am 30.12.2026
    const summary = summarizeEntries([
      {
        kind: "work",
        minutes: 0,
        projectPath: "Work ▸ Urlaub",
        start: "2026-12-30T07:00:00Z",
        end: "2026-12-30T15:00:00Z",
        allDay: true,
        date: "2026-12-30",
        type: "VACATION",
        dayShare: 1,
      },
      {
        kind: "personal",
        minutes: 165,
        projectPath: "Ehrenamt ▸ DRK",
        start: "2026-12-30T11:00:00Z",
        end: "2026-12-30T13:45:00Z",
      },
    ]);
    expect(summary.overlapMinutes).toBe(0);
    expect(summary.totalMinutes).toBe(165);
    expect(summary.byKind).toEqual({ work: 0, personal: 165 });
    expect(summary.byProject["Work ▸ Urlaub"]).toBeUndefined();
    expect(summary.absences).toEqual([
      { date: "2026-12-30", type: "VACATION", dayShare: 1 },
    ]);
  });

  it("fasst geteilte Abwesenheiten eines Tags zusammen, höchstens ein Tag", () => {
    const half = {
      kind: "work" as const,
      minutes: 0,
      projectPath: null,
      allDay: true,
      date: "2026-12-29",
      type: "VACATION",
      dayShare: 0.5,
    };
    const summary = summarizeEntries([half, half, half]);
    expect(summary.absences).toEqual([
      { date: "2026-12-29", type: "VACATION", dayShare: 1 },
    ]);
  });
});
