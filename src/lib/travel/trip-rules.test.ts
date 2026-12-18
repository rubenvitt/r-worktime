import { describe, expect, it } from "vitest";
import {
  classifyTrip,
  distanceMeters,
  isCovered,
  type Place,
  placeAt,
  roundOutward,
  shortPlaceName,
  type TripFacts,
  tripNotes,
} from "./trip-rules";

const home: Place = {
  name: "Zuhause",
  kind: "home",
  latitude: 52.3759,
  longitude: 9.732,
  radiusM: 500,
};
const sew: Place = {
  name: "Bruchsal (SEW)",
  kind: "work",
  latitude: 49.1247,
  longitude: 8.5989,
  radiusM: 1000,
};
const places = [home, sew];

const trip = (extra: Partial<TripFacts> = {}): TripFacts => ({
  mode: "car",
  startTime: new Date("2026-12-16T15:03:00Z"),
  endTime: new Date("2026-12-16T20:41:00Z"),
  startName: null,
  endName: null,
  startLat: null,
  startLon: null,
  endLat: null,
  endLon: null,
  ...extra,
});

describe("distanceMeters", () => {
  it("rechnet Hannover–Bruchsal auf rund 370 km", () => {
    const km =
      distanceMeters(
        home.latitude,
        home.longitude,
        sew.latitude,
        sew.longitude,
      ) / 1000;
    expect(km).toBeGreaterThan(360);
    expect(km).toBeLessThan(380);
  });
});

describe("placeAt", () => {
  it("findet den Ort im Radius, sonst keinen", () => {
    expect(placeAt(places, 49.125, 8.6)?.name).toBe("Bruchsal (SEW)");
    expect(placeAt(places, 50, 8)).toBeNull();
    expect(placeAt(places, null, 8)).toBeNull();
  });
});

describe("classifyTrip", () => {
  it("Ziel Arbeitsort: Dienstreise, Fahrt nach <Ort>", () => {
    expect(
      classifyTrip(
        trip({
          startLat: 52.376,
          startLon: 9.732,
          endLat: 49.125,
          endLon: 8.6,
        }),
        places,
        false,
      ),
    ).toEqual({ purpose: "work", title: "Fahrt nach Bruchsal (SEW)" });
  });

  it("vom Arbeitsort nach Hause: Rückfahrt", () => {
    expect(
      classifyTrip(
        trip({
          startLat: 49.125,
          startLon: 8.6,
          endLat: 52.376,
          endLon: 9.732,
        }),
        places,
        false,
      ),
    ).toEqual({ purpose: "work", title: "Rückfahrt von Bruchsal (SEW)" });
  });

  it("vom Arbeitsort woandershin: Fahrt von <Ort>", () => {
    expect(
      classifyTrip(
        trip({ startLat: 49.125, startLon: 8.6, endLat: 50, endLon: 8 }),
        places,
        false,
      ).title,
    ).toBe("Fahrt von Bruchsal (SEW)");
  });

  it("ohne Arbeitsort privat, Titel aus dem Zielnamen", () => {
    expect(
      classifyTrip(
        trip({ endName: "Hauptstraße 1, 30159 Hannover" }),
        places,
        false,
      ),
    ).toEqual({ purpose: "personal", title: "Fahrt nach Hannover" });
  });

  it("Reisetag macht auch ohne Ort eine Dienstreise", () => {
    expect(classifyTrip(trip(), places, true)).toEqual({
      purpose: "work",
      title: "Fahrt",
    });
  });

  it("nach Hause ohne bekannten Start", () => {
    expect(
      classifyTrip(trip({ endLat: 52.376, endLon: 9.732 }), places, false)
        .title,
    ).toBe("Fahrt nach Hause");
  });

  it("Zug und Flug benennen das Verkehrsmittel", () => {
    expect(
      classifyTrip(
        trip({ mode: "train", endLat: 49.125, endLon: 8.6 }),
        places,
        false,
      ).title,
    ).toBe("Zugfahrt nach Bruchsal (SEW)");
  });
});

describe("shortPlaceName", () => {
  it("nimmt den Ort ohne Postleitzahl", () => {
    expect(shortPlaceName("Hauptstraße 1, 30159 Hannover")).toBe("Hannover");
    expect(shortPlaceName("Bruchsal")).toBe("Bruchsal");
    expect(shortPlaceName(null)).toBeNull();
  });
});

describe("roundOutward", () => {
  it("rundet Beginn ab und Ende auf, auf 5 Minuten", () => {
    const { start, end } = roundOutward(
      new Date("2026-12-16T15:03:00Z"),
      new Date("2026-12-16T20:41:00Z"),
    );
    expect(start.toISOString()).toBe("2026-12-16T15:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-16T20:45:00.000Z");
  });

  it("lässt glatte Zeiten stehen", () => {
    const { start, end } = roundOutward(
      new Date("2026-12-16T15:00:00Z"),
      new Date("2026-12-16T15:30:00Z"),
    );
    expect(end.getTime() - start.getTime()).toBe(30 * 60_000);
  });
});

describe("isCovered", () => {
  const window = {
    start: new Date("2026-12-16T15:00:00Z"),
    end: new Date("2026-12-16T21:00:00Z"),
  };

  it("von Hand nachgetragene Rückfahrt deckt die Fahrt", () => {
    expect(isCovered(window, [window])).toBe(true);
  });

  it("ein kurzer Eintrag am Rand deckt sie nicht", () => {
    expect(
      isCovered(window, [
        {
          start: new Date("2026-12-16T14:45:00Z"),
          end: new Date("2026-12-16T15:15:00Z"),
        },
      ]),
    ).toBe(false);
  });
});

describe("tripNotes", () => {
  it("nennt Strecke, Orte und Fahrzeug", () => {
    expect(
      tripNotes({
        distanceKm: 371,
        vehicle: "Superb",
        startName: "Bruchsal",
        endName: "30159 Hannover",
      }),
    ).toBe("Automatisch erkannt: 371 km, Bruchsal–Hannover, Superb");
  });

  it("ohne Angaben keine Notiz", () => {
    expect(
      tripNotes({
        distanceKm: null,
        vehicle: null,
        startName: null,
        endName: null,
      }),
    ).toBeNull();
  });
});
