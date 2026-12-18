import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  locationPoint: {
    createMany: vi.fn((args: unknown) => args),
    findMany: vi.fn(async (): Promise<unknown[]> => []),
    groupBy: vi.fn(),
  },
  motionActivity: {
    createMany: vi.fn((args: unknown) => args),
    findMany: vi.fn(async (): Promise<unknown[]> => []),
  },
  $transaction: vi.fn(async (operations: unknown[]) =>
    operations.map((op) => ({
      count: (op as { data: unknown[] }).data.length,
    })),
  ),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

import {
  ingestMovement,
  listMovement,
  movementBatchSchema,
  movementDevices,
} from "./movement.service";

beforeEach(() => vi.clearAllMocks());

describe("movementBatchSchema", () => {
  it("macht negative Werte von Core Location zu null", () => {
    const batch = movementBatchSchema.parse({
      device: "iphone-1",
      points: [
        {
          time: "2026-12-16T16:03:00+01:00",
          latitude: 49.1,
          longitude: 8.6,
          accuracyM: 12,
          speedMps: -1,
          courseDeg: -1,
          altitudeM: -3,
        },
      ],
    });
    expect(batch.points[0]).toMatchObject({
      speedMps: null,
      courseDeg: null,
      altitudeM: -3,
      kind: "location",
    });
    expect(batch.activities).toEqual([]);
  });

  it("lehnt Koordinaten außerhalb ab", () => {
    expect(() =>
      movementBatchSchema.parse({
        device: "x",
        points: [{ time: "2026-12-16T16:03:00Z", latitude: 91, longitude: 0 }],
      }),
    ).toThrow();
  });
});

describe("ingestMovement", () => {
  it("speichert Punkte und Bewegungsarten mit Gerät, Duplikate übersprungen", async () => {
    const result = await ingestMovement(
      "u1",
      movementBatchSchema.parse({
        device: "iphone-1",
        points: [
          { time: "2026-12-16T15:03:00Z", latitude: 49.1, longitude: 8.6 },
        ],
        activities: [
          {
            startTime: "2026-12-16T15:00:00Z",
            activity: "automotive",
            confidence: 2,
          },
        ],
      }),
    );
    expect(result).toEqual({
      receivedPoints: 1,
      storedPoints: 1,
      receivedActivities: 1,
      storedActivities: 1,
    });
    const [[points]] = db.locationPoint.createMany.mock.calls as unknown as [
      [{ data: Record<string, unknown>[]; skipDuplicates: boolean }],
    ];
    expect(points.skipDuplicates).toBe(true);
    expect(points.data[0]).toMatchObject({ userId: "u1", device: "iphone-1" });
    expect((points.data[0].time as Date).toISOString()).toBe(
      "2026-12-16T15:03:00.000Z",
    );
  });
});

describe("listMovement", () => {
  it("fragt Berlin-Tage ab, to inklusive", async () => {
    await listMovement("u1", "2026-12-16", "2026-12-16");
    const [[args]] = db.locationPoint.findMany.mock.calls as unknown as [
      [{ where: { time: { gte: Date; lt: Date } } }],
    ];
    expect(args.where.time.gte.toISOString()).toBe("2026-12-15T23:00:00.000Z");
    expect(args.where.time.lt.toISOString()).toBe("2026-12-16T23:00:00.000Z");
  });

  it("to vor from: 400", async () => {
    await expect(
      listMovement("u1", "2026-12-16", "2026-12-15"),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("movementDevices", () => {
  it("nennt je Gerät den letzten Punkt und die Punkte der letzten 24 h", async () => {
    db.locationPoint.groupBy
      .mockResolvedValueOnce([
        { device: "a", _max: { time: new Date("2026-12-18T10:00:00Z") } },
        { device: "b", _max: { time: new Date("2026-12-18T12:00:00Z") } },
      ])
      .mockResolvedValueOnce([{ device: "b", _count: { _all: 42 } }]);
    expect(await movementDevices("u1")).toEqual([
      {
        device: "b",
        lastPointAt: "2026-12-18T12:00:00.000Z",
        pointsLast24h: 42,
      },
      {
        device: "a",
        lastPointAt: "2026-12-18T10:00:00.000Z",
        pointsLast24h: 0,
      },
    ]);
  });
});
