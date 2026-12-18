import { describe, expect, it } from "vitest";
import { mapSkodaTrips } from "./trips";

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
