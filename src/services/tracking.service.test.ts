import { beforeEach, describe, expect, it, vi } from "vitest";

const WORK_ROW = vi.hoisted(() => ({
  id: "w5",
  date: new Date("2026-01-05T00:00:00Z"),
  startTime: new Date("2026-01-05T08:00:00Z"),
  endTime: new Date("2026-01-05T16:00:00Z"),
  duration: 7.5,
  type: "WORK",
  title: null,
  notes: null,
  description: "Projektarbeit",
  projectPath: null,
  source: "MANUAL",
  externalId: null,
  absenceId: null,
  billingStatus: null,
}));

const mocks = vi.hoisted(() => ({
  prisma: {
    project: { findMany: vi.fn(async () => []) },
    userSettings: {
      findUnique: vi.fn(async () => ({
        weeklyWorkHours: 40,
        workDays: [1, 2, 3, 4, 5],
      })),
    },
    runningTimer: {
      findUnique: vi.fn(),
      delete: vi.fn(async () => ({})),
      create: vi.fn(async (args: { data: object }) => args.data),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    timeEntry: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async (): Promise<object[]> => []),
      create: vi.fn(async (args: { data: object }) => ({
        id: "w1",
        ...args.data,
      })),
      update: vi.fn(async (args: { data: object }) => ({
        ...WORK_ROW,
        ...args.data,
      })),
    },
    personalEntry: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async (): Promise<object[]> => []),
      create: vi.fn(async (args: { data: object }) => ({
        id: "p1",
        ...args.data,
      })),
    },
  },
}));

Object.assign(mocks.prisma, {
  $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(mocks.prisma)),
});
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/services/overtime.service", () => ({
  overtimeService: { invalidateCache: vi.fn() },
}));
vi.mock("@/services/sick-timing.service", () => ({
  pushPendingSickEntriesNow: vi.fn(),
}));

const {
  createEntry,
  deleteEntry,
  listEntries,
  startTimer,
  stopTimer,
  updateEntry,
} = await import("./tracking.service");

const START = new Date("2026-01-05T08:00:00Z");
const EMPTY = { title: null, notes: null, projectPath: null };

describe("tracking.service", () => {
  beforeEach(() => vi.clearAllMocks());

  it("legt Arbeit in time_entries und Privates in personal_entries an", async () => {
    const work = await createEntry("u1", {
      start: "2026-01-05T09:00:00+01:00",
      end: "2026-01-05T10:30:00+01:00",
      projectPath: "Work ▸ A",
      title: "Ticket",
      notes: "Review",
    });
    expect(work).toMatchObject({ kind: "work", type: "WORK", minutes: 90 });
    expect(mocks.prisma.timeEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ description: "Ticket - Review" }),
    });

    const personal = await createEntry("u1", {
      start: "2026-01-05T19:00:00+01:00",
      end: "2026-01-05T20:00:00+01:00",
      projectPath: "Ehrenamt",
      title: null,
      notes: null,
    });
    expect(personal.kind).toBe("personal");
    expect(mocks.prisma.personalEntry.create).toHaveBeenCalledOnce();
  });

  it("lehnt Ende vor Beginn und zu lange Einträge ab", async () => {
    await expect(
      createEntry("u1", {
        start: "2026-01-05T10:00:00+01:00",
        end: "2026-01-05T09:00:00+01:00",
        ...EMPTY,
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createEntry("u1", {
        start: "2026-01-05T10:00:00+01:00",
        end: "2026-01-06T11:00:00+01:00",
        ...EMPTY,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("speichert beim Stoppen unter einer Minute nichts", async () => {
    mocks.prisma.runningTimer.findUnique.mockResolvedValueOnce({
      userId: "u1",
      startTime: START,
      title: null,
      notes: null,
      projectPath: null,
    });
    const result = await stopTimer(
      "u1",
      {},
      new Date(START.getTime() + 30_000),
    );
    expect(result).toEqual({ stopped: true, entry: null });
    expect(mocks.prisma.runningTimer.deleteMany).toHaveBeenCalled();
  });

  it("legt nichts an, wenn ein paralleler Stopp schneller war", async () => {
    mocks.prisma.runningTimer.findUnique.mockResolvedValueOnce({
      userId: "u1",
      startTime: START,
      title: null,
      notes: null,
      projectPath: null,
    });
    mocks.prisma.runningTimer.deleteMany.mockResolvedValueOnce({ count: 0 });
    const result = await stopTimer(
      "u1",
      {},
      new Date(START.getTime() + 3_600_000),
    );
    expect(result).toEqual({ stopped: false, entry: null });
    expect(mocks.prisma.personalEntry.create).not.toHaveBeenCalled();
  });

  it("stoppt einen vergessenen Timer mit eigenem Ende oder verwirft ihn", async () => {
    const timer = {
      userId: "u1",
      startTime: START,
      title: null,
      notes: null,
      projectPath: null,
    };
    const twoDaysLater = new Date(START.getTime() + 48 * 3_600_000);

    mocks.prisma.runningTimer.findUnique.mockResolvedValueOnce(timer);
    await expect(stopTimer("u1", {}, twoDaysLater)).rejects.toMatchObject({
      status: 400,
    });

    mocks.prisma.runningTimer.findUnique.mockResolvedValueOnce(timer);
    const ended = await stopTimer(
      "u1",
      { end: "2026-01-05T17:00:00+01:00" },
      twoDaysLater,
    );
    expect(ended.entry).toMatchObject({ minutes: 480 });

    mocks.prisma.runningTimer.findUnique.mockResolvedValueOnce(timer);
    const discarded = await stopTimer("u1", { discard: true }, twoDaysLater);
    expect(discarded).toEqual({ stopped: true, entry: null });
  });

  it("stoppt beim Start einen laufenden Timer und speichert ihn", async () => {
    mocks.prisma.runningTimer.findUnique.mockResolvedValueOnce({
      userId: "u1",
      startTime: START,
      title: "Vorher",
      notes: null,
      projectPath: "Personal",
    });
    const now = new Date(START.getTime() + 45 * 60_000);
    const { stoppedEntry, timer } = await startTimer(
      "u1",
      { title: "Danach", notes: null, projectPath: null },
      now,
    );
    expect(stoppedEntry).toMatchObject({ kind: "personal", minutes: 45 });
    expect(timer).toMatchObject({ title: "Danach", minutes: 0 });
  });

  it("lässt importierte Arbeitseinträge in Ruhe", async () => {
    mocks.prisma.timeEntry.findFirst.mockResolvedValueOnce({
      id: "w9",
      source: "TIMING_SYNC",
    } as never);
    await expect(deleteEntry("u1", "w9")).rejects.toMatchObject({
      status: 409,
    });
  });

  it("lässt nach Timing geschickte und Abwesenheits-Einträge in Ruhe", async () => {
    for (const linked of [
      { externalId: "/time-entries/1" },
      { absenceId: "a1" },
    ]) {
      mocks.prisma.timeEntry.findFirst.mockResolvedValueOnce({
        id: "w8",
        source: "MANUAL",
        externalId: null,
        absenceId: null,
        ...linked,
      } as never);
      await expect(deleteEntry("u1", "w8")).rejects.toMatchObject({
        status: 409,
      });
    }
  });

  it("ändert projektlose Arbeit in place, ohne Dauer und Zuordnung zu verlieren", async () => {
    mocks.prisma.timeEntry.findFirst.mockResolvedValueOnce(WORK_ROW as never);
    const updated = await updateEntry("u1", "w5", { notes: "Pause abgezogen" });
    expect(updated).toMatchObject({ id: "w5", kind: "work", minutes: 450 });
    const { data } = mocks.prisma.timeEntry.update.mock.calls[0][0] as {
      data: Record<string, unknown>;
    };
    // Titel kam aus description, Dauer bleibt 7,5 h
    expect(data).toMatchObject({
      title: "Projektarbeit",
      description: "Projektarbeit - Pause abgezogen",
    });
    expect(data).not.toHaveProperty("duration");
    expect(mocks.prisma.personalEntry.create).not.toHaveBeenCalled();
  });

  it("meldet Überschneidungen beim Anlegen, ohne zu blockieren", async () => {
    mocks.prisma.timeEntry.findMany.mockResolvedValueOnce([
      {
        id: "w7",
        startTime: new Date("2026-12-07T13:45:00Z"),
        endTime: new Date("2026-12-07T15:30:00Z"),
        title: "EHUB",
        notes: null,
        description: "EHUB",
        projectPath: "Work ▸ SEW",
      },
    ]);
    const entry = await createEntry("u1", {
      start: "2026-12-07T15:06:00+01:00",
      end: "2026-12-07T17:02:00+01:00",
      projectPath: "Personal ▸ Flammen",
      title: "Flamme",
      notes: null,
    });
    expect(entry.kind).toBe("personal");
    expect(entry.overlaps).toEqual([
      expect.objectContaining({ id: "w7", kind: "work", overlapMinutes: 84 }),
    ]);
    expect(entry.warning).toContain("14:45–16:30 EHUB (Arbeit)");
    // Der neue Eintrag selbst zählt nicht als Überschneidung
    const [[{ where }]] = mocks.prisma.personalEntry.findMany.mock
      .calls as unknown as [[{ where: Record<string, unknown> }]];
    expect(where).toMatchObject({ userId: "u1", id: { not: "p1" } });
  });

  it("zählt Abwesenheiten nicht als Überschneidung (RWT-24)", async () => {
    await createEntry("u1", {
      start: "2026-12-30T12:00:00+01:00",
      end: "2026-12-30T14:45:00+01:00",
      projectPath: "Ehrenamt ▸ DRK",
      title: null,
      notes: null,
    });
    const [[{ where }]] = mocks.prisma.timeEntry.findMany.mock
      .calls as unknown as [[{ where: Record<string, unknown> }]];
    expect(where.type).toEqual({
      notIn: [
        "VACATION",
        "SICK",
        "HOLIDAY",
        "OVERTIME_REDUCTION",
        "UNPAID_LEAVE",
      ],
    });
  });

  it("liefert Abwesenheiten ganztägig mit Anteil des Tags und 0 Minuten", async () => {
    mocks.prisma.timeEntry.findMany.mockResolvedValueOnce([
      {
        ...WORK_ROW,
        id: "v1",
        type: "VACATION",
        duration: 8,
        source: "TIMEWARP",
      },
      { ...WORK_ROW, id: "s1", type: "SICK", duration: 4 },
      WORK_ROW,
    ]);
    const entries = await listEntries("u1", "2026-01-05", "2026-01-05");
    const byId = Object.fromEntries(entries.map((e) => [e.id, e]));
    expect(byId.v1).toMatchObject({ allDay: true, dayShare: 1, minutes: 0 });
    expect(byId.s1).toMatchObject({ allDay: true, dayShare: 0.5, minutes: 0 });
    expect(byId.w5).toMatchObject({
      allDay: false,
      dayShare: null,
      minutes: 450,
    });
  });

  it("meldet ohne Überschneidung keinen Hinweis", async () => {
    const entry = await createEntry("u1", {
      start: "2026-01-05T19:00:00+01:00",
      end: "2026-01-05T20:00:00+01:00",
      ...EMPTY,
    });
    expect(entry).toMatchObject({ overlaps: [], warning: null });
  });

  it("warnt beim Timerstart in einem vorhandenen Eintrag", async () => {
    const now = new Date("2026-12-07T14:00:00Z");
    mocks.prisma.runningTimer.findUnique.mockResolvedValueOnce(null);
    mocks.prisma.timeEntry.findMany.mockResolvedValueOnce([
      {
        id: "w7",
        startTime: new Date("2026-12-07T13:45:00Z"),
        endTime: new Date("2026-12-07T15:30:00Z"),
        title: "EHUB",
        notes: null,
        description: null,
        projectPath: null,
      },
    ]);
    const result = await startTimer("u1", EMPTY, now);
    expect(result.overlaps.map((o) => o.id)).toEqual(["w7"]);
    expect(result.warning).toMatch(/^Der Timer läuft parallel zu 14:45–16:30/);
  });
});
