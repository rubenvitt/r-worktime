// Schlanker Client für die inoffizielle MySkoda-API: Anmeldung über VW Identity
// (OIDC mit PKCE) und die zwei Abfragen fürs Reise-Tracking (Garage, Einzelfahrten).
// Nachgebaut nach myskoda 2.17.3 (github.com/skodaconnect/myskoda), damit kein
// zweiter Dienst nötig ist. Ändert Skoda die Anmeldung, zuerst dort nachsehen.

import { createHash, randomBytes } from "node:crypto";

export const SKODA_CLIENT_ID =
  "7f045eee-7003-4379-9968-9355ed2adb06@apps_vw-dilab_com";
export const SKODA_REDIRECT_URI = "myskoda://redirect/login/";
const APP_PREFIX = "myskoda://";
const BASE_URL_IDENT = "https://identity.vwgroup.io";
const BASE_URL_SKODA = "https://mysmob.api.connect.skoda-auto.cz";
const SCOPE =
  "address badge birthdate cars driversLicense dealers email mileage mbb nationalIdentifier openid phone profession profile vin";
const MAX_REDIRECTS = 15;
const TIMEOUT_MS = 30_000;
const GENERATIONS =
  "connectivityGenerations=MOD1&connectivityGenerations=MOD2&connectivityGenerations=MOD3&connectivityGenerations=MOD4";

export type FetchLike = typeof fetch;

/** Anmeldung bei Skoda gescheitert; message ist für die Oberfläche gedacht. */
export class SkodaAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkodaAuthError";
  }
}

export class SkodaApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "SkodaApiError";
  }
}

export interface SkodaTokens {
  accessToken: string;
  refreshToken: string;
}

export interface SkodaVehicle {
  vin: string;
  name: string;
}

interface IdkState {
  csrf: string;
  hmac: string;
  relayState: string;
}

/** CSRF, HMAC und RelayState aus dem `window._IDK`-Block der Anmeldeseite. */
export function parseIdkState(html: string): IdkState | null {
  const start = html.indexOf("window._IDK");
  if (start < 0) return null;
  const block = html.slice(start, html.indexOf("</script>", start));
  const csrf = block.match(/csrf_token:\s*'([^']+)'/)?.[1];
  const hmac = block.match(/"hmac":"([^"]+)"/)?.[1];
  const relayState = block.match(/"relayState":"([^"]+)"/)?.[1];
  if (!csrf || !hmac || !relayState) return null;
  return { csrf, hmac, relayState };
}

const NONCE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/** Wie myskoda: 16 Zeichen aus Großbuchstaben und Ziffern. */
function nonce(): string {
  return [...randomBytes(16)]
    .map((byte) => NONCE_ALPHABET[byte % NONCE_ALPHABET.length])
    .join("");
}

function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Cookies je Host; reicht für den Anmeldeablauf bei identity.vwgroup.io. */
class CookieJar {
  private readonly byHost = new Map<string, Map<string, string>>();

  store(url: string, response: Response) {
    const host = new URL(url).host;
    const cookies = this.byHost.get(host) ?? new Map<string, string>();
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const index = pair.indexOf("=");
      if (index > 0) {
        cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
      }
    }
    this.byHost.set(host, cookies);
  }

  header(url: string): string | undefined {
    const cookies = this.byHost.get(new URL(url).host);
    if (!cookies || cookies.size === 0) return undefined;
    return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }
}

export class SkodaClient {
  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  private async send(
    url: string,
    init: RequestInit,
    jar?: CookieJar,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    const cookie = jar?.header(url);
    if (cookie) headers.set("cookie", cookie);
    const response = await this.fetchImpl(url, {
      ...init,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    jar?.store(url, response);
    return response;
  }

  /** Folgt Weiterleitungen, bis eine HTML-Seite kommt. */
  private async page(
    url: string,
    init: RequestInit,
    jar: CookieJar,
  ): Promise<string> {
    let response = await this.send(url, init, jar);
    let current = url;
    for (let i = 0; i < MAX_REDIRECTS; i++) {
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location) break;
      current = new URL(location, current).toString();
      response = await this.send(current, { method: "GET" }, jar);
    }
    return response.text();
  }

  /** Anmeldung mit E-Mail und Passwort; das Passwort wird nirgends gespeichert. */
  async login(email: string, password: string): Promise<SkodaTokens> {
    const jar = new CookieJar();
    const verifier = nonce();
    const params = new URLSearchParams({
      client_id: SKODA_CLIENT_ID,
      nonce: nonce(),
      redirect_uri: SKODA_REDIRECT_URI,
      response_type: "code",
      scope: SCOPE,
      code_challenge: pkceChallenge(verifier),
      code_challenge_method: "s256",
      prompt: "login",
    });

    const first = parseIdkState(
      await this.page(
        `${BASE_URL_IDENT}/oidc/v1/authorize?${params}`,
        { method: "GET" },
        jar,
      ),
    );
    if (!first) {
      throw new SkodaAuthError(
        "Die Skoda-Anmeldeseite hat sich geändert. Anmeldung gerade nicht möglich.",
      );
    }

    const second = parseIdkState(
      await this.page(
        `${BASE_URL_IDENT}/signin-service/v1/${SKODA_CLIENT_ID}/login/identifier`,
        {
          method: "POST",
          body: new URLSearchParams({
            relayState: first.relayState,
            email,
            hmac: first.hmac,
            _csrf: first.csrf,
          }),
        },
        jar,
      ),
    );
    if (!second) {
      throw new SkodaAuthError("Diese E-Mail-Adresse kennt Skoda nicht.");
    }

    let response = await this.send(
      `${BASE_URL_IDENT}/signin-service/v1/${SKODA_CLIENT_ID}/login/authenticate`,
      {
        method: "POST",
        body: new URLSearchParams({
          relayState: second.relayState,
          email,
          password,
          hmac: second.hmac,
          _csrf: second.csrf,
        }),
      },
      jar,
    );

    let current = `${BASE_URL_IDENT}/signin-service/v1/${SKODA_CLIENT_ID}/login/authenticate`;
    let code: string | null = null;
    for (let i = 0; i < MAX_REDIRECTS; i++) {
      const location = response.headers.get("location");
      if (!location) break;
      if (location.startsWith(APP_PREFIX)) {
        code = new URL(location).searchParams.get("code");
        break;
      }
      if (location.includes("terms-and-conditions")) {
        throw new SkodaAuthError(
          "Skoda verlangt neue Nutzungsbedingungen. Bitte einmal in der MySkoda-App anmelden und zustimmen.",
        );
      }
      if (location.includes("consent/marketing")) {
        throw new SkodaAuthError(
          "Skoda fragt nach einer Marketing-Einwilligung. Bitte einmal in der MySkoda-App anmelden und sie beantworten.",
        );
      }
      current = new URL(location, current).toString();
      response = await this.send(current, { method: "GET" }, jar);
    }
    if (!code) {
      throw new SkodaAuthError("E-Mail-Adresse oder Passwort stimmen nicht.");
    }

    const exchange = await this.send(
      `${BASE_URL_SKODA}/api/v1/authentication/exchange-authorization-code?tokenType=CONNECT`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code,
          redirectUri: SKODA_REDIRECT_URI,
          verifier,
        }),
      },
    );
    return this.tokensOf(exchange);
  }

  /** Neue Tokens aus dem Refresh-Token; der alte ist danach verbraucht. */
  async refresh(refreshToken: string): Promise<SkodaTokens> {
    const response = await this.send(
      `${BASE_URL_SKODA}/api/v1/authentication/refresh-token?tokenType=CONNECT`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: refreshToken }),
      },
    );
    if (response.status === 400 || response.status === 401) {
      throw new SkodaAuthError(
        "Die Skoda-Anmeldung ist abgelaufen. Bitte neu verbinden.",
      );
    }
    return this.tokensOf(response);
  }

  private async tokensOf(response: Response): Promise<SkodaTokens> {
    if (!response.ok) {
      throw new SkodaApiError(
        `Skoda-Anmeldung fehlgeschlagen (HTTP ${response.status})`,
        response.status,
      );
    }
    const body = (await response.json()) as Partial<SkodaTokens>;
    if (!body.accessToken || !body.refreshToken) {
      throw new SkodaApiError("Skoda hat keine Tokens geliefert", 502);
    }
    return { accessToken: body.accessToken, refreshToken: body.refreshToken };
  }

  private async get(accessToken: string, path: string): Promise<unknown> {
    const response = await this.send(`${BASE_URL_SKODA}/api${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      throw new SkodaApiError(
        `Skoda-API antwortet mit HTTP ${response.status}`,
        response.status,
      );
    }
    return response.json();
  }

  async vehicles(accessToken: string): Promise<SkodaVehicle[]> {
    const garage = (await this.get(
      accessToken,
      `/v2/garage?${GENERATIONS}`,
    )) as {
      vehicles?: { vin?: string; name?: string; title?: string }[] | null;
    };
    return (garage.vehicles ?? [])
      .filter((vehicle) => vehicle.vin)
      .map((vehicle) => ({
        vin: vehicle.vin as string,
        name: vehicle.name || vehicle.title || "Skoda",
      }));
  }

  /** Rohantwort von /v1/trip-statistics/{vin}/single-trips im Zeitraum. */
  async singleTrips(
    accessToken: string,
    vin: string,
    from: Date,
    to: Date,
  ): Promise<unknown> {
    const query = new URLSearchParams({
      timezone: "Europe/Berlin",
      from: from.toISOString().replace(/\.\d{3}Z$/, "Z"),
      to: to.toISOString().replace(/\.\d{3}Z$/, "Z"),
    });
    return this.get(
      accessToken,
      `/v1/trip-statistics/${encodeURIComponent(vin)}/single-trips?${query}`,
    );
  }
}
