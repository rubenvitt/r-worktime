import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  gitEvent: {
    upsert: vi.fn((args: unknown) => args),
    deleteMany: vi.fn((args: unknown) => args),
    findMany: vi.fn(async (): Promise<unknown[]> => []),
  },
  gitCollector: {
    upsert: vi.fn((args: unknown) => args),
    findUnique: vi.fn(async (): Promise<{ lastSeenAt: Date } | null> => null),
  },
  $transaction: vi.fn(async (operations: unknown[]) => operations),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

import {
  gitActivity,
  gitActivitySchema,
  gitEventBatchSchema,
  ingestGitEvents,
  listGitEvents,
} from "./git-event.service";

const ID = "a".repeat(64);
const commit = {
  id: ID,
  type: "commit",
  occurredAt: "2026-12-07T08:52:00+01:00",
  repo: "t4f-landingpage",
  repoPath: "sew/t4f-landingpage",
  remote: "dev.azure.com/sew-tis4future/TIS/t4f-landingpage",
  branch: "feature/13769-redis-abloesen",
  ticket: "13769",
  sha: "a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0",
  subject: "feat(sessions): remove redis & use jdbc",
  project: "Work ▸ SEW",
};

const row = (time: string, extra: object = {}) => ({
  ...commit,
  occurredAt: new Date(time),
  isMerge: false,
  ...extra,
});

describe("gitEventBatchSchema", () => {
  it("nimmt Commits und Checkouts an, kürzt den Betreff", () => {
    const parsed = gitEventBatchSchema.parse({
      events: [
        { ...commit, subject: "x".repeat(300) },
        {
          id: "b".repeat(64),
          type: "checkout",
          occurredAt: "2026-12-07T06:34:00Z",
          repo: "t4f-landingpage",
          repoPath: "sew/t4f-landingpage",
          branch: "main",
        },
      ],
    });
    expect(parsed.events[0].subject).toHaveLength(120);
    expect(parsed.events[1]).toMatchObject({
      sha: null,
      ticket: null,
      isMerge: false,
    });
  });

  it("lehnt absolute Pfade ab", () => {
    for (const repoPath of ["/Users/ruben/dev/x", "~/dev/x", "C:\\dev\\x"]) {
      expect(
        gitEventBatchSchema.safeParse({ events: [{ ...commit, repoPath }] })
          .success,
      ).toBe(false);
    }
  });

  it("entfernt Schema und Zugangsdaten aus dem Remote", () => {
    const parsed = gitEventBatchSchema.parse({
      events: [
        { ...commit, remote: "https://ruben:geheim@dev.azure.com/org/p/repo" },
      ],
    });
    expect(parsed.events[0].remote).toBe("dev.azure.com/org/p/repo");
  });

  it("lehnt unbekannte Arten, kaputte IDs und zu große Stapel ab", () => {
    const invalid = [
      { events: [{ ...commit, type: "review" }] },
      { events: [{ ...commit, id: "kurz" }] },
      { events: Array.from({ length: 501 }, () => commit) },
    ];
    for (const body of invalid) {
      expect(gitEventBatchSchema.safeParse(body).success).toBe(false);
    }
  });
});

describe("ingestGitEvents", () => {
  beforeEach(() => vi.clearAllMocks());

  const now = new Date("2026-12-08T16:30:12+01:00");
  const parse = (events: object[]) =>
    gitEventBatchSchema.parse({ events }).events;

  it("schreibt je ID genau eine Zeile und meldet den Collector", async () => {
    const result = await ingestGitEvents("u1", parse([commit, commit]), now);
    expect(result).toEqual({ received: 2, upserted: 2 });
    expect(db.gitEvent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_id: { userId: "u1", id: ID } },
        create: expect.objectContaining({
          userId: "u1",
          id: ID,
          ticket: "13769",
        }),
        update: expect.not.objectContaining({ id: ID }),
      }),
    );
    expect(db.gitCollector.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { lastSeenAt: now } }),
    );
  });

  it("meldet den Collector auch ohne Ereignisse", async () => {
    expect(await ingestGitEvents("u1", [], now)).toEqual({
      received: 0,
      upserted: 0,
    });
    expect(db.gitEvent.upsert).not.toHaveBeenCalled();
    expect(db.gitCollector.upsert).toHaveBeenCalledTimes(1);
  });

  it("verwirft Ereignisse älter als 60 Tage und räumt alte auf", async () => {
    const old = { ...commit, occurredAt: "2026-10-01T09:00:00+02:00" };
    const result = await ingestGitEvents("u1", parse([old]), now);
    expect(result).toEqual({ received: 1, upserted: 0 });
    expect(db.gitEvent.upsert).not.toHaveBeenCalled();
    expect(db.gitEvent.deleteMany).toHaveBeenCalledWith({
      where: {
        userId: "u1",
        occurredAt: { lt: new Date("2026-10-09T15:30:12Z") },
      },
    });
  });
});

describe("gitActivitySchema", () => {
  it("nimmt Tage und Zeitpunkte mit Offset", () => {
    expect(
      gitActivitySchema.safeParse({ from: "2026-12-07", to: "2026-12-08" })
        .success,
    ).toBe(true);
    expect(
      gitActivitySchema.safeParse({
        from: "2026-12-07T08:00:00+01:00",
        to: "2026-12-07T12:00:00+01:00",
        ticket: "13769",
      }).success,
    ).toBe(true);
    expect(
      gitActivitySchema.safeParse({ from: "gestern", to: "heute" }).success,
    ).toBe(false);
  });
});

describe("gitActivity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.gitEvent.findMany.mockResolvedValue([
      row("2026-12-07T07:34:00+01:00", {
        id: "c1",
        type: "checkout",
        sha: null,
        subject: null,
      }),
      row("2026-12-07T08:52:00+01:00"),
      row("2026-12-08T10:00:00+01:00", {
        id: "x1",
        repo: "infra",
        repoPath: "sew/infra",
        branch: "main",
        ticket: null,
        project: null,
        sha: "ffffffffffffffffffffffffffffffffffffffff",
        subject: "chore: bump",
      }),
    ]);
    db.gitCollector.findUnique.mockResolvedValue({
      lastSeenAt: new Date("2026-12-08T15:30:12Z"),
    });
  });

  it("gruppiert Sitzungen nach Berliner Tag, Zeiten mit Offset", async () => {
    const result = await gitActivity("u1", {
      from: "2026-12-07",
      to: "2026-12-08",
    });
    expect(db.gitEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: "u1",
          // 90 Minuten Rand, damit Sitzungen am Rand vollständig sind
          occurredAt: {
            gte: new Date("2026-12-06T22:30:00+01:00"),
            lt: new Date("2026-12-09T01:30:00+01:00"),
          },
        },
      }),
    );
    expect(result).toEqual({
      days: [
        {
          date: "2026-12-07",
          sessions: [
            {
              start: "2026-12-07T07:34:00+01:00",
              end: "2026-12-07T08:52:00+01:00",
              repo: "t4f-landingpage",
              branch: "feature/13769-redis-abloesen",
              ticket: "13769",
              project: "Work ▸ SEW",
              commits: [
                {
                  at: "2026-12-07T08:52:00+01:00",
                  subject: "feat(sessions): remove redis & use jdbc",
                  sha: "a1b2c3d",
                },
              ],
            },
          ],
        },
        {
          date: "2026-12-08",
          sessions: [expect.objectContaining({ repo: "infra", ticket: null })],
        },
      ],
      collectorLastSeen: "2026-12-08T16:30:12+01:00",
    });
  });

  it("filtert nach Ticket und Repo erst nach dem Bilden der Sitzungen", async () => {
    const byTicket = await gitActivity("u1", {
      from: "2026-12-07",
      to: "2026-12-08",
      ticket: "13769",
    });
    expect(byTicket.days.map((day) => day.date)).toEqual(["2026-12-07"]);
    const byRepo = await gitActivity("u1", {
      from: "2026-12-07",
      to: "2026-12-08",
      repo: "Infra",
    });
    expect(byRepo.days.map((day) => day.date)).toEqual(["2026-12-08"]);
  });

  it("lässt Sitzungen außerhalb eines Zeitfensters weg", async () => {
    const result = await gitActivity("u1", {
      from: "2026-12-07T09:00:00+01:00",
      to: "2026-12-08T09:00:00+01:00",
    });
    expect(result.days).toEqual([]);
  });

  it("ohne Meldung des Collectors ist collectorLastSeen null", async () => {
    db.gitEvent.findMany.mockResolvedValue([]);
    db.gitCollector.findUnique.mockResolvedValue(null);
    expect(
      await gitActivity("u1", { from: "2026-12-07", to: "2026-12-07" }),
    ).toEqual({ days: [], collectorLastSeen: null });
  });

  it("lehnt ein Ende vor dem Beginn ab", async () => {
    await expect(
      gitActivity("u1", { from: "2026-12-08", to: "2026-12-07" }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("listGitEvents", () => {
  it("liefert die Rohereignisse eines Zeitraums", async () => {
    db.gitEvent.findMany.mockResolvedValue([row("2026-12-07T08:52:00+01:00")]);
    const result = await listGitEvents("u1", {
      from: "2026-12-07",
      to: "2026-12-07",
      ticket: "13769",
    });
    expect(db.gitEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: "u1", ticket: "13769" }),
      }),
    );
    expect(result.truncated).toBe(false);
    expect(result.events[0]).toMatchObject({
      id: ID,
      type: "commit",
      occurredAt: "2026-12-07T08:52:00+01:00",
      repoPath: "sew/t4f-landingpage",
      isMerge: false,
    });
  });
});
