import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    userSettings: { findUnique: vi.fn(async () => null) },
    runningTimer: {
      findUnique: vi.fn(),
      delete: vi.fn(async () => ({})),
      create: vi.fn(async (args: { data: object }) => args.data),
    },
    timeEntry: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async (args: { data: object }) => ({
        id: "w1",
        ...args.data,
      })),
    },
    personalEntry: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async (args: { data: object }) => ({
        id: "p1",
        ...args.data,
      })),
    },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/services/overtime.service", () => ({
  overtimeService: { invalidateCache: vi.fn() },
}));
vi.mock("@/services/sick-timing.service", () => ({
  pushPendingSickEntriesNow: vi.fn(),
}));

const { createEntry, deleteEntry, startTimer, stopTimer } = await import(
  "./tracking.service"
);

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
    const result = await stopTimer("u1", new Date(START.getTime() + 30_000));
    expect(result).toEqual({ stopped: true, entry: null });
    expect(mocks.prisma.runningTimer.delete).toHaveBeenCalled();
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
});
