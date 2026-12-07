import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import {
  absencesFromBackup,
  captureRulesFromBackup,
  keepMissingSyncFields,
  lifeAreasFromBackup,
  personalEntriesFromBackup,
  projectsFromBackup,
  resolveRestoreSource,
  restoreAbsenceId,
  settingsFromBackup,
  travelDaysFromBackup,
} from "./backup-restore";

describe("resolveRestoreSource", () => {
  it("übernimmt eine gültige Quelle aus neuen Backups", () => {
    expect(resolveRestoreSource({ type: "WORK", source: "TIMING_SYNC" })).toBe(
      "TIMING_SYNC",
    );
  });

  it("wendet für Alt-Backups die Regeln der Migration an", () => {
    expect(
      resolveRestoreSource({
        type: "WORK",
        description: "Anfangs-Überstunden-Saldo: 12h",
      }),
    ).toBe("ADJUSTMENT");
    expect(resolveRestoreSource({ type: "HOLIDAY", description: null })).toBe(
      "HOLIDAY",
    );
    expect(resolveRestoreSource({ type: "WORK", description: "Alpha" })).toBe(
      "MANUAL",
    );
    expect(resolveRestoreSource({ type: "WORK", source: "UNKNOWN" })).toBe(
      "MANUAL",
    );
  });
});

describe("keepMissingSyncFields", () => {
  const existing = {
    source: "TIMING_SYNC",
    externalId: "/time-entries/1",
    title: "Alpha | 101: Backend",
    notes: "API-Design",
    projectPath: "Work ▸ Firma ▸ Kunde A",
    billingStatus: "Billable",
  };
  const fromBackup = {
    source: "MANUAL",
    externalId: null,
    title: null,
    notes: null,
    projectPath: null,
    billingStatus: null,
    duration: 2,
  };

  it("stuft vorhandene Sync-Einträge durch Alt-Backups nicht herab", () => {
    const legacyEntry = { type: "WORK", duration: "2" };
    expect(keepMissingSyncFields(fromBackup, legacyEntry, existing)).toEqual({
      ...existing,
      duration: 2,
    });
  });

  it("nimmt die Werte neuer Backups vollständig", () => {
    const newEntry = { ...fromBackup, type: "WORK" };
    expect(keepMissingSyncFields(fromBackup, newEntry, existing)).toEqual(
      fromBackup,
    );
  });
});

describe("settingsFromBackup", () => {
  it("übernimmt den Kontext nur, wenn das Backup einen hat", () => {
    expect(settingsFromBackup({ agentContext: "# Regeln" }).agentContext).toBe(
      "# Regeln",
    );
    expect(settingsFromBackup({})).not.toHaveProperty("agentContext");
  });

  it("akzeptiert alte Backups und ignoriert entfernte Felder", () => {
    const legacy = {
      id: "s1",
      userId: "u1",
      weeklyWorkHours: "38.5",
      workDays: [1, 2, 3, 4],
      defaultStartTime: "08:00",
      defaultEndTime: "16:30",
      breakDuration: "0.75",
      timezone: "Europe/London",
      overtimeNotification: false,
      language: "en",
      theme: "dark",
      createdAt: "2025-09-12T10:00:00.000Z",
      updatedAt: "2025-09-12T10:00:00.000Z",
    };
    expect(settingsFromBackup(legacy)).toEqual({
      weeklyWorkHours: 38.5,
      workDays: [1, 2, 3, 4],
      annualVacationDays: 30,
      workProjectRoots: ["Work"],
    });
  });

  it("übernimmt den Urlaubsanspruch neuer Backups (Decimal als String)", () => {
    expect(
      settingsFromBackup({
        weeklyWorkHours: "40",
        workDays: [1, 2, 3, 4, 5],
        annualVacationDays: "27.5",
        workProjectRoots: ["Job", "Job"],
      }),
    ).toEqual({
      weeklyWorkHours: 40,
      workDays: [1, 2, 3, 4, 5],
      annualVacationDays: 27.5,
      workProjectRoots: ["Job"],
    });
  });

  it("fällt bei fehlenden oder ungültigen Werten auf Standardwerte zurück", () => {
    expect(
      settingsFromBackup({
        weeklyWorkHours: "abc",
        workDays: [],
        annualVacationDays: 99,
        workProjectRoots: [""],
      }),
    ).toEqual({
      weeklyWorkHours: 40,
      workDays: [1, 2, 3, 4, 5],
      annualVacationDays: 30,
      workProjectRoots: ["Work"],
    });
    expect(settingsFromBackup(null)).toEqual({
      weeklyWorkHours: 40,
      workDays: [1, 2, 3, 4, 5],
      annualVacationDays: 30,
      workProjectRoots: ["Work"],
    });
  });
});

describe("travelDaysFromBackup", () => {
  it("liefert für alte Backups ohne Reisetage null", () => {
    expect(travelDaysFromBackup({ entries: [] })).toBeNull();
    expect(travelDaysFromBackup(undefined)).toBeNull();
    expect(travelDaysFromBackup({ travelDays: "kaputt" })).toBeNull();
  });

  it("übernimmt Reisetage als Datums-Key, auch aus ISO-Zeitstempeln", () => {
    expect(
      travelDaysFromBackup({
        travelDays: [
          { date: "2026-03-02", isTravel: true },
          { date: "2026-03-03T00:00:00.000Z", isTravel: false },
        ],
      }),
    ).toEqual([
      { date: "2026-03-02", isTravel: true },
      { date: "2026-03-03", isTravel: false },
    ]);
  });

  it("verwirft ungültige Zeilen und behält bei Dubletten die letzte", () => {
    expect(
      travelDaysFromBackup({
        travelDays: [
          { date: "2026-02-30", isTravel: true },
          { date: "2026-03-02", isTravel: "ja" },
          null,
          { date: "2026-03-02", isTravel: true },
          { date: "2026-03-02", isTravel: false },
        ],
      }),
    ).toEqual([{ date: "2026-03-02", isTravel: false }]);
  });

  it("liefert für ein leeres Feld eine leere Liste", () => {
    expect(travelDaysFromBackup({ travelDays: [] })).toEqual([]);
  });
});

describe("absencesFromBackup", () => {
  const valid = {
    id: "old-1",
    source: "TIMEWARP",
    externalUid: "uid-1@timewarp",
    kind: "SPECIAL_LEAVE",
    rawType: "SONDERURLAUB",
    startDate: "2026-11-02",
    endDate: "2026-11-03",
    halfDay: false,
    status: "ACTIVE",
    sequence: 2,
    lastSeenAt: "2026-10-11T08:00:00.000Z",
    suppressedDates: ["2026-11-03", "kaputt", "2026-11-02", "2026-11-03"],
  };

  it("liefert null für Backups ohne Abwesenheiten (älteres Format)", () => {
    expect(absencesFromBackup({ entries: [] })).toBeNull();
    expect(absencesFromBackup(null)).toBeNull();
  });

  it("übernimmt gültige Abwesenheiten, Datum auch als ISO-Zeitstempel", () => {
    const result = absencesFromBackup({
      absences: [
        valid,
        {
          id: "old-2",
          source: "MANUAL",
          kind: "VACATION",
          startDate: "2026-08-03T00:00:00.000Z",
          endDate: "2026-08-07T00:00:00.000Z",
          status: "ACTIVE",
        },
      ],
    });
    expect(result).toEqual([
      {
        id: "old-1",
        source: "TIMEWARP",
        externalUid: "uid-1@timewarp",
        kind: "SPECIAL_LEAVE",
        rawType: "SONDERURLAUB",
        startDate: "2026-11-02",
        endDate: "2026-11-03",
        halfDay: false,
        status: "ACTIVE",
        sequence: 2,
        lastSeenAt: "2026-10-11T08:00:00.000Z",
        suppressedDates: ["2026-11-02", "2026-11-03"],
      },
      {
        id: "old-2",
        source: "MANUAL",
        externalUid: null,
        kind: "VACATION",
        rawType: null,
        startDate: "2026-08-03",
        endDate: "2026-08-07",
        halfDay: false,
        status: "ACTIVE",
        sequence: null,
        lastSeenAt: null,
        suppressedDates: [],
      },
    ]);
  });

  it("verwirft ungültige Zeilen", () => {
    const result = absencesFromBackup({
      absences: [
        { ...valid, kind: "SICK" },
        { ...valid, source: "OUTLOOK" },
        { ...valid, status: "DONE" },
        { ...valid, startDate: "2026-13-01" },
        { ...valid, startDate: "2026-11-05", endDate: "2026-11-04" },
        { ...valid, id: undefined },
        "kaputt",
      ],
    });
    expect(result).toEqual([]);
  });
});

describe("restoreAbsenceId", () => {
  const ids = new Map([["old-1", "new-1"]]);

  it("übersetzt die alte ID auf die wiederhergestellte Abwesenheit", () => {
    expect(restoreAbsenceId({ absenceId: "old-1" }, ids)).toBe("new-1");
  });

  it("entkoppelt Einträge, deren Abwesenheit nicht im Backup ist", () => {
    expect(restoreAbsenceId({ absenceId: "fehlt" }, ids)).toBeNull();
    expect(restoreAbsenceId({ absenceId: null }, ids)).toBeNull();
  });

  it("lässt das Feld bei älteren Backups unangetastet (undefined)", () => {
    expect(restoreAbsenceId({}, ids)).toBeUndefined();
  });
});

describe("projectsFromBackup", () => {
  it("liefert null für ältere Backups ohne Projekte", () => {
    expect(projectsFromBackup({ entries: [] })).toBeNull();
    expect(projectsFromBackup(null)).toBeNull();
  });

  it("normalisiert Pfade, sortiert Eltern vor Kinder und verwirft Leeres", () => {
    const result = projectsFromBackup({
      projects: [
        {
          id: "p2",
          path: "Work ▸  Kunde A ",
          name: "egal",
          color: "blue",
          work: false,
          archivedAt: "2026-01-02T00:00:00.000Z",
          timingPaths: ["Alt ▸ Kunde", 3, "Alt ▸ Kunde"],
        },
        { id: "p1", path: "Work", work: true },
        { id: "p3", path: " ▸ " },
        { id: "p4", path: "Hobby", archivedAt: "kein Datum" },
        "kaputt",
      ],
    });
    expect(result).toEqual([
      {
        path: "Hobby",
        name: "Hobby",
        color: null,
        work: false,
        archivedAt: null,
        timingPaths: [],
      },
      {
        path: "Work",
        name: "Work",
        color: null,
        work: true,
        archivedAt: null,
        timingPaths: [],
      },
      {
        path: "Work ▸ Kunde A",
        name: "Kunde A",
        color: "blue",
        work: false,
        archivedAt: "2026-01-02T00:00:00.000Z",
        timingPaths: ["Alt ▸ Kunde"],
      },
    ]);
  });

  it("nimmt bei doppelten Pfaden die letzte Zeile", () => {
    const result = projectsFromBackup({
      projects: [
        { path: "Work", color: "red" },
        { path: "Work", color: "green" },
      ],
    });
    expect(result?.map((p) => p.color)).toEqual(["green"]);
  });
});

describe("personalEntriesFromBackup", () => {
  const valid = {
    id: "x",
    date: "2026-03-01",
    startTime: "2026-03-01T09:00:00.000Z",
    endTime: "2026-03-01T10:30:00.000Z",
    duration: "1.50",
    title: "Lesen",
    notes: "",
    projectPath: "Hobby ▸  Bücher",
    externalId: "timing-1",
    source: "TIMING_SYNC",
  };

  it("liefert null für ältere Backups ohne private Zeit", () => {
    expect(personalEntriesFromBackup({ entries: [] })).toBeNull();
  });

  it("übernimmt gültige Einträge mit normalisiertem Pfad", () => {
    expect(personalEntriesFromBackup({ personalEntries: [valid] })).toEqual([
      {
        id: "x",
        date: "2026-03-01",
        startTime: "2026-03-01T09:00:00.000Z",
        endTime: "2026-03-01T10:30:00.000Z",
        duration: 1.5,
        title: "Lesen",
        notes: null,
        projectPath: "Hobby ▸ Bücher",
        externalId: "timing-1",
        source: "TIMING_SYNC",
      },
    ]);
  });

  it("verwirft kaputte Zeilen und setzt unbekannte Quellen auf MANUAL", () => {
    const result = personalEntriesFromBackup({
      personalEntries: [
        { ...valid, date: "01.03.2026" },
        { ...valid, startTime: "gestern" },
        { ...valid, endTime: "2026-03-01T08:00:00.000Z" },
        { ...valid, duration: "viel" },
        { ...valid, source: "UNBEKANNT", projectPath: null, externalId: null },
      ],
    });
    expect(result).toHaveLength(1);
    expect(result?.[0]).toMatchObject({
      source: "MANUAL",
      projectPath: null,
      externalId: null,
    });
  });
});

describe("lifeAreasFromBackup", () => {
  it("liefert null für ältere Backups ohne Bereiche", () => {
    expect(lifeAreasFromBackup({ entries: [] })).toBeNull();
  });

  it("übernimmt gültige Bereiche und verwirft kaputte", () => {
    expect(
      lifeAreasFromBackup({
        lifeAreas: [
          {
            id: "a1",
            name: " Sport ",
            color: "#f00",
            sort: 2,
            zunderAreaId: "z1",
            archivedAt: null,
          },
          { id: "a2", name: "Lokal", sort: "x", archivedAt: "kaputt" },
          { id: "", name: "ohne ID" },
          { id: "a3", name: "" },
        ],
      }),
    ).toEqual([
      {
        id: "a1",
        name: "Sport",
        color: "#f00",
        sort: 2,
        zunderAreaId: "z1",
        archivedAt: null,
      },
      {
        id: "a2",
        name: "Lokal",
        color: null,
        sort: 0,
        zunderAreaId: null,
        archivedAt: null,
      },
    ]);
  });
});

describe("projectsFromBackup mit Bereichen", () => {
  it("übernimmt areaId auf jeder Ebene, aber nur, wenn das Feld da ist", () => {
    const projects = projectsFromBackup({
      projects: [
        { path: "Sport", areaId: "a1" },
        { path: "Sport ▸ Laufen", areaId: "a2" },
        { path: "Sport ▸ Rad", areaId: null },
        { path: "Alt" },
      ],
    });
    expect(projects?.map((p) => [p.path, p.areaId])).toEqual([
      ["Alt", undefined],
      ["Sport", "a1"],
      ["Sport ▸ Laufen", "a2"],
      ["Sport ▸ Rad", null],
    ]);
  });
});

describe("captureRulesFromBackup", () => {
  it("liefert null für ältere Backups ohne Regeln", () => {
    expect(captureRulesFromBackup({ entries: [] })).toBeNull();
  });

  it("übernimmt gültige Regeln mit normalisiertem Pfad", () => {
    expect(
      captureRulesFromBackup({
        captureRules: [
          { kind: "host", key: " docs.example.test ", projectPath: "A ▸  B" },
          { kind: "app", key: "Editor", projectPath: "A" },
          { kind: "window", key: "x", projectPath: "A" },
          { kind: "app", key: "", projectPath: "A" },
          { kind: "app", key: "Mail", projectPath: "" },
        ],
      }),
    ).toEqual([
      { kind: "host", key: "docs.example.test", projectPath: "A ▸ B" },
      { kind: "app", key: "Editor", projectPath: "A" },
    ]);
  });
});
