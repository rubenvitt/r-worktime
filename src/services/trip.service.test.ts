import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const db = {
    trip: {
      findUnique: vi.fn(async (): Promise<unknown> => null),
      findFirst: vi.fn(async (): Promise<unknown> => null),
      findMany: vi.fn(async (): Promise<unknown[]> => []),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    travelPlace: {
      findMany: vi.fn(async (): Promise<unknown[]> => []),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    userSettings: { findUnique: vi.fn(async () => null) },
    travelDay: {
      findUnique: vi.fn(async (): Promise<unknown> => null),
    },
    timeEntry: {
      findMany: vi.fn(async (): Promise<unknown[]> => []),
      create: vi.fn(async (_args: unknown) => ({ id: "work1" })),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    personalEntry: {
      findMany: vi.fn(async (): Promise<unknown[]> => []),
      create: vi.fn(async (_args: unknown) => ({ id: "pers1" })),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    $transaction: vi.fn(),
  };
  return db;
});
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/services/project.service", () => ({
  getWorkRoots: vi.fn(async () => ["Work"]),
}));
vi.mock("@/services/overtime.service", () => ({
  overtimeService: { invalidateCache: vi.fn() },
}));

import { overtimeService } from "@/services/overtime.service";
import {
  deleteTrips,
  ingestTrips,
  mergeSkodaDuplicates,
  tripBatchSchema,
  tripPatchSchema,
  updateTrip,
} from "./trip.service";

const sew = {
  name: "Bruchsal (SEW)",
  kind: "work",
  latitude: 49.1247,
  longitude: 8.5989,
  radiusM: 1000,
};

const input = {
  externalId: "5663485899",
  vehicle: "Superb",
  mode: "car" as const,
  startTime: "2026-12-16T16:03:00+01:00",
  endTime: "2026-12-16T21:41:00+01:00",
  distanceKm: 371,
  startName: "Bruchsal",
  endName: "Hannover",
  startLat: 49.125,
  startLon: 8.6,
  endLat: 52.376,
  endLon: 9.732,
};

let lastRow: Record<string, unknown> = {};

beforeEach(() => {
  vi.clearAllMocks();
  db.trip.create.mockImplementation(async ({ data }: { data: object }) => {
    lastRow = {
      id: "trip1",
      purposeBy: "auto",
      entryId: null,
      entryKind: null,
      ...data,
    };
    return lastRow;
  });
  db.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === "function" ? arg(db) : arg,
  );
  db.trip.update.mockImplementation(async ({ data }: { data: object }) => ({
    ...lastRow,
    ...data,
  }));
  db.travelPlace.findMany.mockResolvedValue([sew]);
});

describe("tripBatchSchema", () => {
  it("lehnt Ende vor Beginn ab", () => {
    expect(() =>
      tripBatchSchema.parse({
        source: "skoda",
        trips: [{ ...input, endTime: "2026-12-16T15:00:00+01:00" }],
      }),
    ).toThrow();
  });

  it("setzt Verkehrsmittel Auto als Standard", () => {
    const { mode: _mode, ...rest } = input;
    const parsed = tripBatchSchema.parse({ source: "skoda", trips: [rest] });
    expect(parsed.trips[0].mode).toBe("car");
  });
});

describe("tripPatchSchema", () => {
  it("verlangt purpose oder mode", () => {
    expect(() => tripPatchSchema.parse({})).toThrow();
    expect(tripPatchSchema.parse({ purpose: "personal" })).toEqual({
      purpose: "personal",
    });
  });
});

describe("ingestTrips", () => {
  it("bucht eine neue Fahrt vom Arbeitsort als Reisezeit (Arbeit, gerundet)", async () => {
    const result = await ingestTrips("u1", "skoda", [input]);

    expect(result).toMatchObject({ created: 1, booked: 1 });
    const [[args]] = db.timeEntry.create.mock.calls;
    const { data } = args as { data: Record<string, unknown> };
    expect(data).toMatchObject({
      title: "Fahrt von Bruchsal (SEW)",
      projectPath: "Work ▸ INNOQ ▸ 🚂 Reisezeit",
      source: "TRAVEL",
      externalId: "trip:trip1",
      billingStatus: "not_billable",
      type: "WORK",
    });
    expect((data.startTime as Date).toISOString()).toBe(
      "2026-12-16T15:00:00.000Z",
    );
    expect((data.endTime as Date).toISOString()).toBe(
      "2026-12-16T20:45:00.000Z",
    );
    expect(db.trip.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          purpose: "work",
          status: "booked",
          entryId: "work1",
          entryKind: "work",
        }),
      }),
    );
    expect(overtimeService.invalidateCache).toHaveBeenCalledWith("u1");
  });

  it("private Fahrt landet in der privaten Zeit", async () => {
    await ingestTrips("u1", "skoda", [
      {
        ...input,
        startLat: 52.37,
        startLon: 9.73,
        endLat: 52.4,
        endLon: 9.8,
        endName: "Laatzen",
      },
    ]);
    expect(db.personalEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        title: "Fahrt nach Laatzen",
        projectPath: "Personal",
      }),
    });
    expect(db.timeEntry.create).not.toHaveBeenCalled();
    expect(overtimeService.invalidateCache).not.toHaveBeenCalled();
  });

  it("bucht nicht, wenn die Fahrt schon von Hand eingetragen ist", async () => {
    db.timeEntry.findMany.mockResolvedValueOnce([
      {
        startTime: new Date("2026-12-16T15:00:00Z"),
        endTime: new Date("2026-12-16T21:00:00Z"),
      },
    ]);
    const result = await ingestTrips("u1", "skoda", [input]);
    expect(result.booked).toBe(0);
    expect(db.timeEntry.create).not.toHaveBeenCalled();
    expect(db.trip.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "overlap", entryId: null }),
      }),
    );
  });

  it("Abwesenheiten decken keine Fahrt: Urlaub bleibt Eigenschaft des Tags (RWT-24)", async () => {
    await ingestTrips("u1", "skoda", [input]);
    const where = (
      db.timeEntry.findMany.mock.calls as unknown as [
        [{ where: Record<string, unknown> }],
      ]
    )
      .map(([args]) => args.where)
      .find((w) => "endTime" in w);
    expect(where?.type).toEqual({
      notIn: [
        "VACATION",
        "SICK",
        "HOLIDAY",
        "OVERTIME_REDUCTION",
        "UNPAID_LEAVE",
      ],
    });
  });

  it("kurze Fahrten werden nicht gebucht", async () => {
    await ingestTrips("u1", "skoda", [
      { ...input, endTime: "2026-12-16T16:06:00+01:00" },
    ]);
    expect(db.timeEntry.create).not.toHaveBeenCalled();
    expect(db.personalEntry.create).not.toHaveBeenCalled();
  });

  it("lässt unveränderte Fahrten in Ruhe", async () => {
    db.trip.findUnique.mockResolvedValueOnce({
      id: "trip1",
      ...input,
      startTime: new Date(input.startTime),
      endTime: new Date(input.endTime),
      distanceKm: 371,
    });
    const result = await ingestTrips("u1", "skoda", [input]);
    expect(result).toMatchObject({ unchanged: 1, created: 0 });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("eine Korrektur von Hand überlebt den nächsten Abruf", async () => {
    const existing = {
      id: "trip1",
      ...input,
      startTime: new Date(input.startTime),
      endTime: new Date("2026-12-16T21:30:00+01:00"),
      distanceKm: 371,
      purpose: "personal",
      purposeBy: "manual",
      entryId: "pers0",
      entryKind: "personal",
    };
    db.trip.findUnique.mockResolvedValueOnce(existing);
    db.trip.update.mockImplementation(async ({ data }: { data: object }) => ({
      ...existing,
      ...data,
    }));

    await ingestTrips("u1", "skoda", [input]);

    expect(db.personalEntry.deleteMany).toHaveBeenCalledWith({
      where: { id: "pers0", userId: "u1", source: "TRAVEL" },
    });
    expect(db.personalEntry.create).toHaveBeenCalled();
    expect(db.timeEntry.create).not.toHaveBeenCalled();
  });
});

describe("Skoda-Fahrten mit wechselnder ID", () => {
  it("erkennt dieselbe Fahrt am Beginn und aktualisiert sie statt sie neu anzulegen", async () => {
    const existing = {
      id: "trip1",
      ...input,
      externalId: "alte-id",
      startTime: new Date(input.startTime),
      endTime: new Date("2026-12-16T18:00:00+01:00"),
      distanceKm: 120,
      purpose: "personal",
      purposeBy: "auto",
      modeBy: "auto",
      entryId: "pers0",
      entryKind: "personal",
    };
    db.trip.findFirst.mockResolvedValueOnce(existing);
    db.trip.update.mockImplementation(async ({ data }: { data: object }) => ({
      ...existing,
      ...data,
    }));

    const result = await ingestTrips("u1", "skoda", [
      { ...input, externalId: "neue-id" },
    ]);

    expect(result).toMatchObject({ created: 0, updated: 1 });
    expect(db.trip.create).not.toHaveBeenCalled();
    const [[args]] = db.trip.update.mock.calls;
    expect((args as { data: Record<string, unknown> }).data).toMatchObject({
      externalId: "neue-id",
    });
    expect(db.personalEntry.deleteMany).toHaveBeenCalledWith({
      where: { id: "pers0", userId: "u1", source: "TRAVEL" },
    });
  });

  it("Handy-Fahrten werden nicht über den Beginn zusammengeführt", async () => {
    await ingestTrips("u1", "phone", [input]);
    expect(db.trip.findFirst).not.toHaveBeenCalled();
    expect(db.trip.create).toHaveBeenCalled();
  });

  it("räumt Dubletten auf: längste Fassung bleibt, Korrektur geht über", async () => {
    const row = (id: string, end: string, extra: object = {}) => ({
      id,
      ...input,
      externalId: id,
      startTime: new Date(input.startTime),
      endTime: new Date(end),
      distanceKm: 1,
      purpose: "personal",
      purposeBy: "auto",
      modeBy: "auto",
      entryId: null,
      entryKind: null,
      updatedAt: new Date("2026-12-16T22:00:00Z"),
      ...extra,
    });
    const full = row("voll", "2026-12-16T21:41:00+01:00");
    db.trip.findMany.mockResolvedValueOnce([
      row("teil", "2026-12-16T17:00:00+01:00", {
        entryId: "pers0",
        entryKind: "personal",
        purpose: "work",
        purposeBy: "manual",
      }),
      full,
      row("kopie", "2026-12-16T21:41:00+01:00", {
        updatedAt: new Date("2026-12-16T21:00:00Z"),
      }),
    ]);
    db.trip.update.mockImplementation(async ({ data }: { data: object }) => ({
      ...full,
      ...data,
    }));

    const removed = await mergeSkodaDuplicates("u1");

    expect(removed).toBe(2);
    expect(db.personalEntry.deleteMany).toHaveBeenCalledWith({
      where: { id: "pers0", userId: "u1", source: "TRAVEL" },
    });
    expect(db.trip.deleteMany).toHaveBeenCalledWith({
      where: { userId: "u1", id: { in: ["kopie", "teil"] } },
    });
    const [[args]] = db.trip.update.mock.calls;
    expect(args).toMatchObject({
      where: { id: "voll" },
      data: { purpose: "work", purposeBy: "manual" },
    });
    expect(db.timeEntry.create).toHaveBeenCalled();
  });

  it("ohne Dubletten passiert nichts", async () => {
    db.trip.findMany.mockResolvedValueOnce([]);
    expect(await mergeSkodaDuplicates("u1")).toBe(0);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("updateTrip", () => {
  it("ignorieren löscht den gebuchten Eintrag", async () => {
    const existing = {
      id: "trip1",
      ...input,
      startTime: new Date(input.startTime),
      endTime: new Date(input.endTime),
      distanceKm: 371,
      purpose: "work",
      purposeBy: "auto",
      status: "booked",
      entryId: "work1",
      entryKind: "work",
      source: "skoda",
    };
    db.trip.findFirst.mockResolvedValueOnce(existing);
    let current: object = existing;
    db.trip.update.mockImplementation(async ({ data }: { data: object }) => {
      current = { ...current, ...data };
      return current;
    });

    const view = await updateTrip("u1", "trip1", { purpose: "ignore" });

    expect(db.timeEntry.deleteMany).toHaveBeenCalledWith({
      where: { id: "work1", userId: "u1", source: "TRAVEL" },
    });
    expect(view).toMatchObject({
      purpose: "ignore",
      purposeBy: "manual",
      status: "ignored",
      entryId: null,
    });
    expect(overtimeService.invalidateCache).toHaveBeenCalledWith("u1");
  });

  it("unbekannte Fahrt: 404", async () => {
    await expect(
      updateTrip("u1", "x", { purpose: "work" }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("listTrips", () => {
  it("nimmt den ganzen Berliner Tag, auch die Stunde nach Mitternacht", async () => {
    const { listTrips } = await import("./trip.service");
    await listTrips("u1", "2026-12-16", "2026-12-16");
    const [[args]] = db.trip.findMany.mock.calls as unknown as [
      [{ where: { startTime: { gte: Date; lt: Date } } }],
    ];
    expect(args.where.startTime.gte.toISOString()).toBe(
      "2026-12-15T23:00:00.000Z",
    );
    expect(args.where.startTime.lt.toISOString()).toBe(
      "2026-12-16T23:00:00.000Z",
    );
  });
});

describe("listTrips mit Buchung", () => {
  it("hängt Projekt und gerundete Zeiten des Eintrags an", async () => {
    const { listTrips } = await import("./trip.service");
    db.trip.findMany.mockResolvedValueOnce([
      {
        ...lastRow,
        id: "t1",
        source: "phone",
        mode: "train",
        modeBy: "auto",
        purpose: "work",
        purposeBy: "auto",
        status: "booked",
        startTime: new Date("2026-12-16T07:02:00Z"),
        endTime: new Date("2026-12-16T08:01:00Z"),
        distanceKm: null,
        entryId: "e1",
        entryKind: "work",
      },
    ]);
    db.timeEntry.findMany.mockResolvedValueOnce([
      {
        id: "e1",
        projectPath: "Work ▸ INNOQ ▸ 🚂 Reisezeit",
        startTime: new Date("2026-12-16T07:00:00Z"),
        endTime: new Date("2026-12-16T08:05:00Z"),
      },
    ]);
    const [trip] = await listTrips("u1", "2026-12-16", "2026-12-16");
    expect(trip.booking).toEqual({
      projectPath: "Work ▸ INNOQ ▸ 🚂 Reisezeit",
      start: "2026-12-16T08:00:00+01:00",
      end: "2026-12-16T09:05:00+01:00",
    });
  });
});

describe("Handy-Fahrten", () => {
  it("ein von Hand gewähltes Verkehrsmittel überlebt den nächsten Lauf", async () => {
    const existing = {
      ...lastRow,
      id: "trip9",
      source: "phone",
      externalId: "iPhone:x",
      vehicle: null,
      mode: "train",
      modeBy: "manual",
      purposeBy: "auto",
      startTime: new Date(input.startTime),
      endTime: new Date(input.endTime),
      distanceKm: 371,
      startName: "Bruchsal",
      endName: "Hannover",
      startLat: 49.125,
      startLon: 8.6,
      endLat: 52.376,
      endLon: 9.732,
    };
    db.trip.findUnique.mockResolvedValueOnce(existing);
    const result = await ingestTrips("u1", "phone", [
      { ...input, externalId: "iPhone:x", vehicle: null, mode: "unclear" },
    ]);
    expect(result.unchanged).toBe(1);
    expect(db.trip.update).not.toHaveBeenCalled();
  });

  it("deleteTrips entfernt Fahrt und gebuchten Eintrag", async () => {
    db.trip.findMany.mockResolvedValueOnce([
      { id: "t1", entryId: "e1", entryKind: "work" },
    ]);
    expect(await deleteTrips("u1", ["t1"])).toBe(1);
    expect(db.timeEntry.deleteMany).toHaveBeenCalledWith({
      where: { id: "e1", userId: "u1", source: "TRAVEL" },
    });
    expect(db.trip.deleteMany).toHaveBeenCalledWith({
      where: { userId: "u1", id: { in: ["t1"] } },
    });
    expect(overtimeService.invalidateCache).toHaveBeenCalledWith("u1");
  });
});
