import { describe, expect, it } from "vitest";
import { parseIdkState, SkodaAuthError, SkodaClient } from "./client";

const idkPage = (relay: string) => `<html><head><script>
window._IDK = {
  templateModel: {"clientLegalEntityModel":{"clientId":"x"},"template":"loginIdentifier","hmac":"hmac-${relay}","relayState":"${relay}","emailPasswordForm":{"email":null}},
  csrf_parameterName: '_csrf',
  csrf_token: 'csrf-${relay}',
  baseUrl: 'https://identity.vwgroup.io'
}
</script></head></html>`;

interface Call {
  url: string;
  method: string;
  body: string;
  cookie: string | null;
}

function fakeSkoda(options: { wrongPassword?: boolean } = {}) {
  const calls: Call[] = [];
  const respond = (
    status: number,
    body: string,
    headers: Record<string, string> = {},
  ) =>
    new Response(status >= 300 && status < 400 ? null : body, {
      status,
      headers,
    });

  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: init?.body ? String(init.body) : "",
      cookie: headers.get("cookie"),
    });
    if (url.includes("/oidc/v1/authorize")) {
      return respond(302, "", {
        location: "/signin-service/v1/client/login?relayState=r1",
        "set-cookie": "SESSION=abc; Path=/; HttpOnly",
      });
    }
    if (url.includes("/login?relayState=r1"))
      return respond(200, idkPage("r1"));
    if (url.endsWith("/login/identifier")) return respond(200, idkPage("r2"));
    if (url.endsWith("/login/authenticate")) {
      return respond(302, "", {
        location: options.wrongPassword
          ? "https://identity.vwgroup.io/signin-service/v1/client/login/authenticate?error=login.errors.password_invalid"
          : "https://identity.vwgroup.io/oidc/v1/oauth/sso?clientId=x",
      });
    }
    if (url.includes("error=login.errors")) return respond(200, idkPage("r3"));
    if (url.includes("/oidc/v1/oauth/sso")) {
      return respond(302, "", {
        location: "myskoda://redirect/login/?code=the-code&state=s",
      });
    }
    if (url.includes("exchange-authorization-code")) {
      return respond(
        200,
        JSON.stringify({
          accessToken: "acc",
          refreshToken: "ref",
          idToken: "id",
        }),
      );
    }
    if (url.includes("refresh-token")) {
      return JSON.parse(String(init?.body)).token === "expired"
        ? respond(401, "")
        : respond(
            200,
            JSON.stringify({ accessToken: "acc2", refreshToken: "ref2" }),
          );
    }
    if (url.includes("/api/v2/garage")) {
      return respond(
        200,
        JSON.stringify({
          vehicles: [{ vin: "TMB123", name: "Superb", title: "Škoda Superb" }],
        }),
      );
    }
    if (url.includes("/single-trips"))
      return respond(200, JSON.stringify({ dailyTrips: [] }));
    return respond(404, "");
  }) as typeof fetch;

  return { fetchImpl, calls };
}

describe("parseIdkState", () => {
  it("liest CSRF, HMAC und RelayState", () => {
    expect(parseIdkState(idkPage("r1"))).toEqual({
      csrf: "csrf-r1",
      hmac: "hmac-r1",
      relayState: "r1",
    });
  });

  it("ohne Block null", () => {
    expect(parseIdkState("<html></html>")).toBeNull();
  });
});

describe("SkodaClient.login", () => {
  it("läuft den Anmeldeablauf durch und tauscht den Code", async () => {
    const { fetchImpl, calls } = fakeSkoda();
    const tokens = await new SkodaClient(fetchImpl).login("a@b.de", "geheim");

    expect(tokens).toEqual({ accessToken: "acc", refreshToken: "ref" });
    const identifier = calls.find((call) =>
      call.url.endsWith("/login/identifier"),
    );
    expect(identifier?.body).toContain("relayState=r1");
    expect(identifier?.body).toContain("_csrf=csrf-r1");
    expect(identifier?.cookie).toBe("SESSION=abc");
    const authenticate = calls.find((call) =>
      call.url.endsWith("/login/authenticate"),
    );
    expect(authenticate?.body).toContain("relayState=r2");
    expect(authenticate?.body).toContain("password=geheim");
    const exchange = calls.find((call) =>
      call.url.includes("exchange-authorization-code"),
    );
    const body = JSON.parse(exchange?.body ?? "{}");
    expect(body.code).toBe("the-code");
    expect(body.verifier).toMatch(/^[A-Z0-9]{16}$/);
    // PKCE: die Challenge ist der SHA-256 des Verifiers
    const authorize = new URL(calls[0].url);
    expect(authorize.searchParams.get("code_challenge_method")).toBe("s256");
    expect(authorize.searchParams.get("code_challenge")).toHaveLength(43);
  });

  it("falsches Passwort: verständlicher Fehler", async () => {
    const { fetchImpl } = fakeSkoda({ wrongPassword: true });
    await expect(
      new SkodaClient(fetchImpl).login("a@b.de", "falsch"),
    ).rejects.toThrow(SkodaAuthError);
  });
});

describe("SkodaClient.refresh und Abfragen", () => {
  it("erneuert Tokens und liest die Fahrzeuge", async () => {
    const { fetchImpl, calls } = fakeSkoda();
    const client = new SkodaClient(fetchImpl);
    const tokens = await client.refresh("ref");
    expect(tokens.refreshToken).toBe("ref2");
    expect(await client.vehicles(tokens.accessToken)).toEqual([
      { vin: "TMB123", name: "Superb" },
    ]);
    await client.singleTrips(
      "acc2",
      "TMB123",
      new Date("2026-12-11T16:00:00.123Z"),
      new Date("2026-12-18T16:00:00Z"),
    );
    const trips = new URL(calls[calls.length - 1].url);
    expect(trips.pathname).toBe("/api/v1/trip-statistics/TMB123/single-trips");
    expect(trips.searchParams.get("from")).toBe("2026-12-11T16:00:00Z");
    expect(trips.searchParams.get("timezone")).toBe("Europe/Berlin");
  });

  it("abgelaufener Refresh-Token: neu verbinden", async () => {
    const { fetchImpl } = fakeSkoda();
    await expect(new SkodaClient(fetchImpl).refresh("expired")).rejects.toThrow(
      SkodaAuthError,
    );
  });
});
