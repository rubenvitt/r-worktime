import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  skodaIntegration: {
    findUnique: vi.fn(async (): Promise<unknown> => null),
    upsert: vi.fn(async (_args: unknown) => ({})),
    update: vi.fn(async (_args: unknown) => ({})),
    updateMany: vi.fn(async () => ({ count: 1 })),
    deleteMany: vi.fn(),
    findMany: vi.fn(async (): Promise<unknown[]> => []),
  },
}));
const ingest = vi.hoisted(() => ({
  ingestTrips: vi.fn(
    async (_userId: string, _source: string, trips: unknown[]) => ({
      received: trips.length,
      created: trips.length,
      updated: 0,
      unchanged: 0,
      booked: trips.length,
    }),
  ),
  mergeSkodaDuplicates: vi.fn(async () => 0),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/services/trip.service", () => ingest);

import { decryptSecret, encryptSecret } from "@/lib/crypto";
import {
  connectSkoda,
  isSkodaSyncDue,
  syncSkodaForUser,
} from "./skoda-sync.service";

process.env.TIMING_TOKEN_ENCRYPTION_KEY = "a".repeat(64);

const trips = {
  dailyTrips: [
    {
      date: "2026-12-16",
      trips: [{ id: "1", endTime: "21:41", travelTimeInMin: 338 }],
    },
  ],
};

function fakeApi(refreshStatus = 200) {
  return (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("refresh-token")) {
      return refreshStatus === 200
        ? Response.json({ accessToken: "acc", refreshToken: "new-ref" })
        : new Response(null, { status: refreshStatus });
    }
    if (url.includes("/v2/garage")) {
      return Response.json({ vehicles: [{ vin: "V1", name: "Superb" }] });
    }
    if (url.includes("single-trips")) return Response.json(trips);
    throw new Error(`unerwartet: ${url} ${init?.method}`);
  }) as typeof fetch;
}

function dataOf(call: unknown[] | undefined) {
  const [args] = call ?? [];
  return (args as { data: Record<string, unknown> }).data;
}

beforeEach(() => vi.clearAllMocks());

describe("syncSkodaForUser", () => {
  it("erneuert den Refresh-Token, holt die Fahrten und bucht sie", async () => {
    db.skodaIntegration.findUnique.mockResolvedValue({
      userId: "u1",
      refreshTokenEnc: encryptSecret("old-ref"),
    });

    const result = await syncSkodaForUser("u1", fakeApi());

    expect(result.booked).toBe(1);
    const saved = dataOf(db.skodaIntegration.update.mock.calls[0]);
    expect(decryptSecret(saved.refreshTokenEnc as string)).toBe("new-ref");
    const [[, source, mapped]] = ingest.ingestTrips.mock.calls;
    expect(source).toBe("skoda");
    expect(mapped).toMatchObject([{ externalId: "1", vehicle: "Superb" }]);
    expect(dataOf(db.skodaIntegration.update.mock.calls[1])).toMatchObject({
      lastSyncStatus: "success",
      lastSyncError: null,
    });
  });

  it("abgelaufene Anmeldung löscht den Token und meldet es", async () => {
    db.skodaIntegration.findUnique.mockResolvedValue({
      userId: "u1",
      refreshTokenEnc: encryptSecret("old-ref"),
    });

    await expect(syncSkodaForUser("u1", fakeApi(401))).rejects.toThrow();

    expect(dataOf(db.skodaIntegration.update.mock.calls[0])).toMatchObject({
      refreshTokenEnc: null,
      lastSyncStatus: "error",
      lastSyncError: "Die Skoda-Anmeldung ist abgelaufen. Bitte neu verbinden.",
    });
    expect(ingest.ingestTrips).not.toHaveBeenCalled();
  });

  it("ohne Verbindung: 404", async () => {
    db.skodaIntegration.findUnique.mockResolvedValue(null);
    await expect(syncSkodaForUser("u1", fakeApi())).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("connectSkoda", () => {
  it("falsche Zugangsdaten: 400 mit Klartext, nichts gespeichert", async () => {
    const failing = (async () =>
      new Response("<html></html>", {
        status: 200,
      })) as unknown as typeof fetch;
    await expect(
      connectSkoda("u1", "a@b.de", "x", failing),
    ).rejects.toMatchObject({ status: 400 });
    expect(db.skodaIntegration.upsert).not.toHaveBeenCalled();
  });
});

describe("isSkodaSyncDue", () => {
  const now = new Date("2026-12-18T16:00:00Z");
  it("alle 30 Minuten, nur wenn eingeschaltet", () => {
    expect(isSkodaSyncDue({ syncEnabled: true, lastSyncAt: null }, now)).toBe(
      true,
    );
    expect(
      isSkodaSyncDue(
        { syncEnabled: true, lastSyncAt: new Date("2026-12-18T15:45:00Z") },
        now,
      ),
    ).toBe(false);
    expect(
      isSkodaSyncDue(
        { syncEnabled: true, lastSyncAt: new Date("2026-12-18T15:30:00Z") },
        now,
      ),
    ).toBe(true);
    expect(isSkodaSyncDue({ syncEnabled: false, lastSyncAt: null }, now)).toBe(
      false,
    );
  });
});
