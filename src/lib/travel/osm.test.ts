import { beforeEach, describe, expect, it, vi } from "vitest";
import { airportNear, clearOsmCache, stationNear } from "./osm";

function respond(elements: unknown[], ok = true) {
  return vi.fn(
    async () =>
      new Response(JSON.stringify({ elements }), { status: ok ? 200 : 504 }),
  );
}

beforeEach(() => clearOsmCache());

describe("osm", () => {
  it("liefert den Bahnhofsnamen und fragt gerundet an", async () => {
    const fetchMock = respond([{ tags: { name: "Bruchsal" } }]);
    expect(await stationNear(49.12345, 8.59876, fetchMock)).toBe("Bruchsal");
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    const body = decodeURIComponent(String(init.body));
    expect(body).toContain("around:400,49.123,8.599");
    expect(body).toContain("railway");
  });

  it("merkt sich Antworten, auch leere", async () => {
    const fetchMock = respond([]);
    expect(await airportNear(50, 8, fetchMock)).toBeNull();
    expect(await airportNear(50.0001, 8.0001, fetchMock)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("wirft bei Fehlern, statt still null zu liefern", async () => {
    await expect(stationNear(49, 8, respond([], false))).rejects.toThrow(
      "Overpass HTTP 504",
    );
  });
});
