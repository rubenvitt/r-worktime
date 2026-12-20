import { describe, expect, it } from "vitest";
import {
  dedupeByStart,
  groupSameSkodaTrips,
  legsAtStops,
  mapSkodaTrips,
} from "./trips";

describe("mapSkodaTrips", () => {
  it("älteres Fahrzeug: Beginn aus Ende minus Fahrzeit", () => {
    const [trip] = mapSkodaTrips(
      {
        dailyTrips: [
          {
            date: "2026-01-06",
            trips: [
              {
                id: "5663485899",
                endTime: "18:40",
                mileageInKm: 179,
                travelTimeInMin: 137,
              },
            ],
          },
        ],
      },
      "Superb",
    );
    expect(trip).toMatchObject({
      externalId: "5663485899",
      vehicle: "Superb",
      mode: "car",
      startTime: "2026-01-06T15:23:00.000Z",
      endTime: "2026-01-06T17:40:00.000Z",
      distanceKm: 179,
      startLat: null,
    });
  });

  it("neueres Fahrzeug: Zeiten und Orte aus den Wegpunkten", () => {
    const [trip] = mapSkodaTrips(
      {
        dailyTrips: [
          {
            date: "2026-06-09",
            trips: [
              {
                id: 42,
                startTime: "06:15",
                endTime: "06:57",
                startLocationName: "Home",
                waypoints: [
                  {
                    coordinates: { latitude: 52.2, longitude: 13.2 },
                    departureTime: "2026-06-09T04:15:09.438Z",
                  },
                  {
                    coordinates: { latitude: 52.5, longitude: 13.4 },
                    formattedAddress: "Alexanderplatz 1, 10178 Berlin",
                    arrivalTime: "2026-06-09T04:57:00.352Z",
                  },
                ],
              },
            ],
          },
        ],
      },
      null,
    );
    expect(trip).toMatchObject({
      externalId: "42",
      startTime: "2026-06-09T04:15:09.438Z",
      endTime: "2026-06-09T04:57:00.352Z",
      startLat: 52.2,
      endLon: 13.4,
      startName: "Home",
      endName: "Alexanderplatz 1, 10178 Berlin",
    });
  });

  it("Sommerzeit und Fahrt über Mitternacht", () => {
    const trips = mapSkodaTrips(
      {
        dailyTrips: [
          {
            date: "2026-07-01",
            trips: [
              { id: "s", endTime: "09:00", travelTimeInMin: 30 },
              { id: "m", startTime: "23:50", endTime: "00:20" },
            ],
          },
        ],
      },
      null,
    );
    expect(trips[0].startTime).toBe("2026-07-01T06:30:00.000Z");
    expect(trips[1].startTime).toBe("2026-06-30T21:50:00.000Z");
    expect(trips[1].endTime).toBe("2026-06-30T22:20:00.000Z");
  });

  it("überspringt Fahrten ohne Zeiten und kaputte Tage", () => {
    expect(
      mapSkodaTrips(
        {
          dailyTrips: [
            { date: "2026-01-05", trips: [{ id: "1", travelTimeInMin: 10 }] },
            { date: "x" },
          ],
        },
        null,
      ),
    ).toEqual([]);
    expect(mapSkodaTrips(null, null)).toEqual([]);
  });
});

describe("dedupeByStart", () => {
  const base = {
    externalId: "1",
    vehicle: "Enyaq",
    mode: "car" as const,
    startTime: "2026-12-20T07:49:10Z",
    endTime: "2026-12-20T08:13:00Z",
    startName: null,
    endName: null,
  };

  it("behält je Fahrzeug und Beginn nur die längste Fassung", () => {
    const trips = [
      base,
      { ...base, externalId: "2", endTime: "2026-12-20T09:15:00Z" },
      {
        ...base,
        externalId: "3",
        startTime: "2026-12-20T07:50:00Z",
        endTime: "2026-12-20T08:43:00Z",
      },
      {
        ...base,
        externalId: "4",
        startTime: "2026-12-20T11:00:00Z",
        endTime: "2026-12-20T11:30:00Z",
      },
      { ...base, externalId: "5", vehicle: "Superb" },
    ];
    const ids = dedupeByStart(trips)
      .map((trip) => trip.externalId)
      .sort();
    expect(ids).toEqual(["2", "4", "5"]);
  });
});

describe("groupSameSkodaTrips", () => {
  it("trennt Fahrten, die mehr als zwei Minuten auseinander beginnen", () => {
    const at = (iso: string) => ({
      vehicle: "Enyaq",
      startTime: new Date(iso),
    });
    const groups = groupSameSkodaTrips([
      at("2026-12-19T05:07:51Z"),
      at("2026-12-19T05:07:51Z"),
      at("2026-12-19T07:14:00Z"),
    ]);
    expect(groups.map((group) => group.length)).toEqual([2, 1]);
  });
});

describe("Fahrten mit Pause", () => {
  const wp = (
    lat: number,
    name: string,
    arrival?: string,
    departure?: string,
    km?: number,
  ) => ({
    coordinates: { latitude: lat, longitude: 10.5 },
    locationName: name,
    ...(arrival && { arrivalTime: arrival }),
    ...(departure && { departureTime: departure }),
    ...(km != null && { distanceToNextWaypointInKm: km }),
  });

  it("teilt eine Fahrt an einem langen Halt in zwei Fahrten", () => {
    const trips = mapSkodaTrips(
      {
        dailyTrips: [
          {
            date: "2026-12-19",
            trips: [
              {
                id: "77",
                startTime: "11:34",
                endTime: "13:19",
                mileageInKm: 34,
                travelTimeInMin: 105,
                startLocationName: "Uelzen",
                endLocationName: "Uelzen",
                waypoints: [
                  wp(52.96, "Uelzen", undefined, "2026-12-19T10:34:00Z", 15),
                  wp(
                    53.08,
                    "Bad Bevensen",
                    "2026-12-19T10:49:00Z",
                    "2026-12-19T11:52:00Z",
                    19,
                  ),
                  wp(52.96, "Uelzen", "2026-12-19T12:19:00Z"),
                ],
              },
            ],
          },
        ],
      },
      "Enyaq",
    );
    expect(trips).toHaveLength(2);
    expect(trips[0]).toMatchObject({
      externalId: "77:1",
      startTime: "2026-12-19T10:34:00.000Z",
      endTime: "2026-12-19T10:49:00.000Z",
      distanceKm: 15,
      startName: "Uelzen",
      endName: "Bad Bevensen",
    });
    expect(trips[1]).toMatchObject({
      externalId: "77:2",
      startTime: "2026-12-19T11:52:00.000Z",
      endTime: "2026-12-19T12:19:00.000Z",
      distanceKm: 19,
      startName: "Bad Bevensen",
      endName: "Uelzen",
    });
  });

  it("kurze Halte (unter 10 Minuten) teilen nicht", () => {
    expect(
      legsAtStops([
        wp(52, "A", undefined, "2026-06-09T04:15:09Z"),
        wp(52.1, "B", "2026-06-09T04:20:17Z", "2026-06-09T04:29:00Z"),
        wp(52.2, "C", "2026-06-09T04:57:00Z"),
      ]),
    ).toEqual([[0, 2]]);
  });

  it("mehrere Halte ergeben mehrere Abschnitte", () => {
    expect(
      legsAtStops([
        wp(52, "A", undefined, "2026-06-09T04:00:00Z"),
        wp(52.1, "B", "2026-06-09T04:20:00Z", "2026-06-09T05:00:00Z"),
        wp(52.2, "C", "2026-06-09T05:10:00Z", "2026-06-09T05:12:00Z"),
        wp(52.3, "D", "2026-06-09T05:30:00Z", "2026-06-09T06:00:00Z"),
        wp(52.4, "E", "2026-06-09T06:30:00Z"),
      ]),
    ).toEqual([
      [0, 1],
      [1, 3],
      [3, 4],
    ]);
  });
});
