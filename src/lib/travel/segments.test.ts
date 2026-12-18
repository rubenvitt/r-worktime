import { describe, expect, it } from "vitest";
import {
  buildSegments,
  findStops,
  type RawActivity,
  type RawPoint,
  segmentMode,
} from "./segments";

const T0 = new Date("2026-12-15T07:00:00Z").getTime();
const at = (minutes: number) => new Date(T0 + minutes * 60_000);

function point(
  minutes: number,
  lat: number,
  lon: number,
  speedKmh: number | null = null,
): RawPoint {
  return {
    time: at(minutes),
    latitude: lat,
    longitude: lon,
    accuracyM: 20,
    speedMps: speedKmh == null ? null : speedKmh / 3.6,
    kind: "location",
  };
}

/** Gerade Strecke nach Norden: 0,009° ≈ 1 km je Schritt. */
function track(fromMin: number, toMin: number, kmh: number, lat0 = 49) {
  const result: RawPoint[] = [];
  for (let m = fromMin; m <= toMin; m += 2) {
    const km = ((m - fromMin) / 60) * kmh;
    result.push(point(m, lat0 + km * 0.009, 8.6, kmh));
  }
  return result;
}

const activity = (
  minutes: number,
  kind: string,
  confidence = 2,
): RawActivity => ({ startTime: at(minutes), activity: kind, confidence });

describe("buildSegments", () => {
  it("bildet einen Abschnitt vom letzten Ruhepunkt bis zum ersten danach", () => {
    // Ohne Tempo (Significant Change): Bewegung nur aus Abstand und Zeit ablesbar
    const points = [
      point(-5, 48.97, 8.6, 0),
      ...track(0, 60, 90).map((p, i) =>
        i === 0 ? { ...p, speedMps: null } : p,
      ),
      point(75, 49 + 90 * 0.009, 8.6, 0),
      point(140, 49 + 90 * 0.009, 8.6, 0),
    ];
    const [segment, ...rest] = buildSegments(points, []);
    expect(rest).toHaveLength(0);
    expect(segment.start).toEqual(at(-5));
    expect(segment.end).toEqual(at(60));
    expect(segment.distanceKm).toBeGreaterThan(85);
    expect(segment.distanceKm).toBeLessThan(95);
    expect(segment.maxSpeedKmh).toBe(90);
  });

  it("kurze Halte bleiben im Abschnitt, lange trennen", () => {
    const first = track(0, 30, 100);
    const lat = first[first.length - 1].latitude;
    const short = [...first, ...track(38, 60, 100, lat)];
    expect(buildSegments(short, [])).toHaveLength(1);

    const long = [
      ...first,
      point(40, lat, 8.6, 0),
      point(50, lat, 8.6, 0),
      ...track(60, 90, 100, lat),
    ];
    expect(buildSegments(long, [])).toHaveLength(2);
  });

  it("nutzt Core Motion, auch wenn das GPS lückenhaft ist", () => {
    const points = [point(0, 49, 8.6, 0), point(40, 49.3, 8.6, null)];
    const activities = [
      activity(-5, "stationary"),
      activity(2, "automotive"),
      activity(38, "walking"),
    ];
    const [segment] = buildSegments(points, activities);
    expect(segment.automotiveShare).toBeGreaterThan(0.8);
  });

  it("ignoriert Spaziergänge und kurze Wege", () => {
    expect(buildSegments(track(0, 60, 5), [])).toHaveLength(0);
    expect(buildSegments(track(0, 2, 60), [])).toHaveLength(0);
  });

  it("schneidet Skoda-Fahrten heraus und setzt keinen Anker davor", () => {
    // Mit dem Auto zum Bahnhof (0–20), dann Zug (25–85)
    const car = track(0, 20, 60);
    const stationLat = car[car.length - 1].latitude;
    const points = [
      point(-10, 49, 8.6, 0),
      ...car,
      point(22, stationLat, 8.6, 0),
      ...track(26, 86, 120, stationLat),
    ];
    const segments = buildSegments(points, [], [{ start: at(0), end: at(21) }]);
    expect(segments).toHaveLength(1);
    expect(segments[0].start).toEqual(at(22));
    expect(segments[0].startPoint.lat).toBeCloseTo(stationLat, 5);
  });

  it("erkennt den Flug über die Lücke zwischen zwei Flughäfen", () => {
    const points = [
      point(0, 50.05, 8.57, 0),
      point(10, 50.05, 8.6, 30),
      point(80, 52.56, 13.29, 40),
      point(95, 52.56, 13.29, 0),
    ];
    const [segment] = buildSegments(points, []);
    expect(segment.maxSpeedKmh).toBeGreaterThan(250);
    expect(
      segmentMode(segment, {
        skodaShare: 0,
        startStation: null,
        endStation: null,
      }),
    ).toBe("flight");
  });
});

describe("segmentMode", () => {
  const segment = {
    start: at(0),
    end: at(60),
    startPoint: { lat: 49, lon: 8.6 },
    endPoint: { lat: 50, lon: 8.6 },
    distanceKm: 110,
    maxSpeedKmh: 160,
    automotiveShare: 1,
    stops: [],
  };

  it("Skoda deckt den Abschnitt: Auto", () => {
    expect(
      segmentMode(segment, {
        skodaShare: 0.7,
        startStation: "Bruchsal",
        endStation: "Karlsruhe Hbf",
      }),
    ).toBe("car");
  });

  it("Bahnhof an Start und Ende: Zug", () => {
    expect(
      segmentMode(segment, {
        skodaShare: 0,
        startStation: "Bruchsal",
        endStation: "Karlsruhe Hbf",
      }),
    ).toBe("train");
  });

  it("Halte-Muster: mehrere Halte an Bahnhöfen, Zug auch ohne Bahnhof am Ende", () => {
    expect(
      segmentMode(segment, {
        skodaShare: 0,
        startStation: "Bruchsal",
        endStation: null,
        stopsChecked: 3,
        stopsAtStation: 2,
      }),
    ).toBe("train");
  });

  it("einzelner Halt am Bahnhof reicht nicht (Autobahn neben der Bahn)", () => {
    expect(
      segmentMode(segment, {
        skodaShare: 0,
        startStation: null,
        endStation: null,
        stopsChecked: 4,
        stopsAtStation: 1,
      }),
    ).toBe("unclear");
    expect(
      segmentMode(segment, {
        skodaShare: 0,
        startStation: null,
        endStation: null,
        stopsChecked: 4,
        stopsAtStation: 2,
      }),
    ).toBe("unclear");
  });

  it("sonst unklar", () => {
    expect(
      segmentMode(segment, {
        skodaShare: 0,
        startStation: "Bruchsal",
        endStation: null,
      }),
    ).toBe("unclear");
  });
});

describe("findStops", () => {
  /** Fahrt mit Halten: je Minute ein Punkt, an den Halten bleibt der Ort gleich. */
  function withStops(stopsAt: number[], stopMinutes: number) {
    const result: RawPoint[] = [];
    let lat = 49;
    for (let m = 0; m <= 60; m++) {
      const stopping = stopsAt.some((s) => m > s && m <= s + stopMinutes);
      if (!stopping) lat += 0.015;
      result.push(point(m, lat, 8.6, stopping ? 0 : 100));
    }
    return result;
  }

  it("findet Halte ab 45 s, längste zuerst", () => {
    const stops = findStops(withStops([15, 35], 2));
    expect(stops).toHaveLength(2);
    expect(stops[0].end.getTime() - stops[0].start.getTime()).toBe(120_000);
  });

  it("ignoriert Halte am Anfang und Ende sowie sehr lange Pausen", () => {
    expect(findStops(withStops([1], 2))).toHaveLength(0);
    expect(findStops(withStops([20], 15))).toHaveLength(0);
  });

  it("durchgehende Fahrt hat keine Halte", () => {
    expect(findStops(track(0, 60, 120))).toHaveLength(0);
  });
});
