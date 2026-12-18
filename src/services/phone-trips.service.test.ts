import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  locationPoint: { findMany: vi.fn(), groupBy: vi.fn() },
  motionActivity: { findMany: vi.fn() },
  trip: { findMany: vi.fn() },
}));
const trips = vi.hoisted(() => ({
  ingestTrips: vi.fn(
    async (_user: string, _source: string, inputs: unknown[]) => ({
      received: inputs.length,
      created: inputs.length,
      updated: 0,
      unchanged: 0,
      booked: inputs.length,
    }),
  ),
  deleteTrips: vi.fn(async (_user: string, ids: string[]) => ids.length),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/services/trip.service", () => trips);
vi.mock("@/lib/travel/osm", () => ({
  stationNear: vi.fn(),
  airportNear: vi.fn(),
}));

import { detectPhoneTrips } from "./phone-trips.service";

const NOW = new Date("2026-12-15T12:00:00Z");
const T0 = new Date("2026-12-15T07:00:00Z").getTime();
const at = (minutes: number) => new Date(T0 + minutes * 60_000);

/** Zugfahrt Bruchsal → Karlsruhe-ähnlich: 60 min, 120 km/h nach Norden */
function trainPoints() {
  const points = [];
  for (let m = 0; m <= 60; m += 2) {
    points.push({
      device: "iPhone",
      time: at(m),
      latitude: 49 + (m / 60) * 120 * 0.009,
      longitude: 8.6,
      accuracyM: 20,
      speedMps: m === 0 || m === 60 ? 0 : 120 / 3.6,
      kind: "location",
    });
  }
  return points;
}

const lookups = {
  stationNear: vi.fn(async (lat: number) =>
    lat < 49.5 ? "Bruchsal" : "Frankfurt (Main) Hbf",
  ),
  airportNear: vi.fn(async () => null),
};

/** Regionalzug: je Minute ein Punkt, Halte von 3 min bei Minute 20 und 40 */
function regionalPoints() {
  const points = [];
  let lat = 49;
  for (let m = 0; m <= 60; m++) {
    const stopping = [20, 40].some((s) => m > s && m <= s + 3);
    if (!stopping && m > 0) lat += 0.015;
    points.push({
      device: "iPhone",
      time: at(m),
      latitude: lat,
      longitude: 8.6,
      accuracyM: 20,
      speedMps: stopping || m === 0 ? 0 : 100 / 3.6,
      kind: "location",
    });
  }
  return points;
}

function setup(options: {
  skoda?: { startTime: Date; endTime: Date }[];
  existing?: unknown[];
  points?: unknown[];
}) {
  db.locationPoint.findMany.mockResolvedValue(options.points ?? trainPoints());
  db.motionActivity.findMany.mockResolvedValue([]);
  db.trip.findMany.mockImplementation(
    async (args: { where: { source: string } }) =>
      args.where.source === "skoda"
        ? (options.skoda ?? [])
        : (options.existing ?? []),
  );
}

beforeEach(() => vi.clearAllMocks());

describe("detectPhoneTrips", () => {
  it("bucht eine Zugfahrt mit Bahnhofsnamen", async () => {
    setup({});
    const result = await detectPhoneTrips("u1", NOW, lookups);
    expect(result.segments).toBe(1);
    const [[, source, inputs]] = trips.ingestTrips.mock.calls;
    expect(source).toBe("phone");
    expect(inputs).toEqual([
      expect.objectContaining({
        externalId: `iPhone:${at(0).toISOString()}`,
        mode: "train",
        startName: "Bruchsal",
        endName: "Frankfurt (Main) Hbf",
        startTime: at(0).toISOString(),
        endTime: at(60).toISOString(),
      }),
    ]);
  });

  it("überlässt Fahrten im eigenen Auto Skoda", async () => {
    setup({ skoda: [{ startTime: at(-1), endTime: at(61) }] });
    await detectPhoneTrips("u1", NOW, lookups);
    const [[, , inputs]] = trips.ingestTrips.mock.calls;
    expect(inputs).toEqual([]);
  });

  it("führt eine vorhandene Fahrt weiter und entfernt überholte", async () => {
    setup({
      existing: [
        {
          id: "t1",
          externalId: "iPhone:old",
          startTime: at(4),
          endTime: at(58),
          purposeBy: "auto",
        },
        {
          id: "t2",
          externalId: "iPhone:gone",
          startTime: at(120),
          endTime: at(150),
          purposeBy: "auto",
        },
        {
          id: "t3",
          externalId: "iPhone:kept",
          startTime: at(200),
          endTime: at(230),
          purposeBy: "manual",
        },
      ],
    });
    const result = await detectPhoneTrips("u1", NOW, lookups);
    const [[, , inputs]] = trips.ingestTrips.mock.calls;
    expect(inputs).toEqual([
      expect.objectContaining({ externalId: "iPhone:old" }),
    ]);
    expect(trips.deleteTrips).toHaveBeenCalledWith("u1", ["t2"]);
    expect(result.removed).toBe(1);
  });

  it("erkennt den Zug am Halte-Muster, auch ohne Bahnhof am Ziel", async () => {
    setup({ points: regionalPoints() });
    const stations = {
      // Start (49.0) und die Halte (~49.3, ~49.6) liegen an Bahnhöfen, das Ziel nicht
      stationNear: vi.fn(async (lat: number) =>
        lat < 49.8 ? `Halt ${lat.toFixed(1)}` : null,
      ),
      airportNear: vi.fn(async () => null),
    };
    await detectPhoneTrips("u1", NOW, stations);
    const [[, , inputs]] = trips.ingestTrips.mock.calls;
    expect(inputs).toEqual([
      expect.objectContaining({ mode: "train", startName: "Halt 49.0" }),
    ]);
    // Start, Ziel und zwei Halte nachgeschlagen
    expect(stations.stationNear).toHaveBeenCalledTimes(4);
  });

  it("bucht unklar, wenn Overpass nicht antwortet", async () => {
    setup({});
    const failing = {
      stationNear: vi.fn(async () => {
        throw new Error("down");
      }),
      airportNear: vi.fn(async () => null),
    };
    await detectPhoneTrips("u1", NOW, failing);
    const [[, , inputs]] = trips.ingestTrips.mock.calls;
    expect(inputs).toEqual([
      expect.objectContaining({ mode: "unclear", startName: null }),
    ]);
  });

  it("wartet, bis ein frischer Abschnitt abgeschlossen ist", async () => {
    setup({});
    await detectPhoneTrips("u1", new Date(at(80)), lookups);
    const [[, , inputs]] = trips.ingestTrips.mock.calls;
    expect(inputs).toEqual([]);
  });
});
