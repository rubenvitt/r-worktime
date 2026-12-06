import { describe, expect, it } from "vitest";
import {
  isPkceValue,
  normalizeResource,
  pkceChallenge,
  redirectUriMatches,
  redirectUriProblem,
} from "@/lib/oauth/oauth";
import { safeCallback } from "@/lib/safe-callback";

describe("redirectUriProblem", () => {
  it("lässt https und Loopback-http zu", () => {
    expect(
      redirectUriProblem("https://claude.ai/api/mcp/auth_callback"),
    ).toBeNull();
    expect(redirectUriProblem("http://localhost:33418/callback")).toBeNull();
    expect(redirectUriProblem("http://127.0.0.1/cb")).toBeNull();
    expect(redirectUriProblem("http://[::1]:8080/cb")).toBeNull();
  });

  it("lehnt http auf fremden Hosts, Fragmente und javascript: ab", () => {
    expect(redirectUriProblem("http://example.com/cb")).not.toBeNull();
    expect(redirectUriProblem("https://example.com/cb#x")).not.toBeNull();
    expect(redirectUriProblem("javascript:alert(1)")).not.toBeNull();
    // Die CSP der Zustimmung lässt nur https und localhost als Ziel zu
    expect(redirectUriProblem("dev.example.app:/oauth")).not.toBeNull();
    expect(redirectUriProblem("https://u:p@example.com/cb")).not.toBeNull();
  });
});

describe("redirectUriMatches", () => {
  it("erlaubt bei Loopback einen anderen Port", () => {
    expect(
      redirectUriMatches(
        "http://localhost/callback",
        "http://localhost:4711/callback",
      ),
    ).toBe(true);
  });

  it("verlangt sonst exakte Gleichheit", () => {
    expect(
      redirectUriMatches("https://claude.ai/cb", "https://claude.ai/cb2"),
    ).toBe(false);
    expect(
      redirectUriMatches(
        "http://localhost/callback",
        "http://localhost:1/other",
      ),
    ).toBe(false);
  });
});

describe("PKCE", () => {
  it("rechnet S256 wie RFC 7636, Anhang B", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("prüft Länge und Zeichen", () => {
    expect(isPkceValue("a".repeat(43))).toBe(true);
    expect(isPkceValue("a".repeat(42))).toBe(false);
    expect(isPkceValue(`${"a".repeat(42)}+`)).toBe(false);
  });
});

describe("normalizeResource", () => {
  it("entfernt den Slash am Ende und lehnt Query ab", () => {
    expect(normalizeResource("https://w.example/api/mcp/")).toBe(
      "https://w.example/api/mcp",
    );
    expect(normalizeResource("https://w.example/api/mcp?x=1")).toBeNull();
  });
});

describe("safeCallback", () => {
  it("lässt nur Pfade dieser Seite durch", () => {
    expect(safeCallback("/oauth/authorize?client_id=x")).toBe(
      "/oauth/authorize?client_id=x",
    );
    expect(safeCallback("//evil.example")).toBe("/dashboard");
    expect(safeCallback("/\\evil.example")).toBe("/dashboard");
    expect(safeCallback("https://evil.example")).toBe("/dashboard");
    expect(safeCallback("/\t/evil.example")).toBe("/dashboard");
    expect(safeCallback("/foo/..//evil.example")).toBe("/dashboard");
    expect(safeCallback(null)).toBe("/dashboard");
  });
});
