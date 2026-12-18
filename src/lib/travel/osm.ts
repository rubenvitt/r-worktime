// Reise-Tracking (RWT-15): Bahnhöfe und Flughäfen in der Nähe eines Punkts über die
// öffentliche Overpass-API (OpenStreetMap). Ohne eigene Datenbank oder Dienst; geschickt
// werden nur Start- und Endpunkte erkannter Abschnitte, auf rund 100 m gerundet.
// Fällt Overpass aus, kommt null zurück und der Abschnitt bleibt „unklar“.

const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const TIMEOUT_MS = 15_000;
export const STATION_RADIUS_M = 400;
export const AIRPORT_RADIUS_M = 5000;

type Fetch = typeof fetch;

const cache = new Map<string, string | null>();

/** Auf 3 Nachkommastellen (rund 100 m) gerundet: schont Overpass und verrät weniger. */
function round(value: number) {
  return Math.round(value * 1000) / 1000;
}

export class OsmUnavailableError extends Error {}

async function query(body: string, fetchImpl: Fetch): Promise<unknown[]> {
  const response = await fetchImpl(OVERPASS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "r-worktime travel tracking",
    },
    body: new URLSearchParams({ data: body }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new OsmUnavailableError(`Overpass HTTP ${response.status}`);
  }
  const json = (await response.json()) as { elements?: unknown[] };
  return json.elements ?? [];
}

function nameOf(element: unknown): string | null {
  const tags = (element as { tags?: Record<string, string> }).tags;
  return tags?.name?.trim() || null;
}

async function nearest(
  kind: "station" | "airport",
  lat: number,
  lon: number,
  fetchImpl: Fetch,
): Promise<string | null> {
  const key = `${kind}:${round(lat)},${round(lon)}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const around =
    kind === "station"
      ? `nwr(around:${STATION_RADIUS_M},${round(lat)},${round(lon)})[railway~"^(station|halt)$"][station!=subway];`
      : `nwr(around:${AIRPORT_RADIUS_M},${round(lat)},${round(lon)})[aeroway=aerodrome][iata];`;
  const elements = await query(
    `[out:json][timeout:10];${around}out tags 1;`,
    fetchImpl,
  );
  const name = elements.length > 0 ? (nameOf(elements[0]) ?? kind) : null;
  cache.set(key, name);
  return name;
}

/** Name des Bahnhofs im Umkreis von 400 m, sonst null. */
export function stationNear(
  lat: number,
  lon: number,
  fetchImpl: Fetch = fetch,
) {
  return nearest("station", lat, lon, fetchImpl);
}

/** Name des Flughafens (mit IATA-Code) im Umkreis von 5 km, sonst null. */
export function airportNear(
  lat: number,
  lon: number,
  fetchImpl: Fetch = fetch,
) {
  return nearest("airport", lat, lon, fetchImpl);
}

export function clearOsmCache() {
  cache.clear();
}
