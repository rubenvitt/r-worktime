import { describe, expect, it } from "vitest";
import { clientIp, failureLimiter, proxyHops } from "@/lib/rate-limit";

describe("failureLimiter", () => {
  it("sperrt nach max Fehlversuchen, ein Erfolg setzt zurück", () => {
    const limiter = failureLimiter({ windowMs: 60_000, max: 2 });
    limiter.fail("a");
    expect(limiter.blocked("a")).toBe(false);
    limiter.fail("a");
    expect(limiter.blocked("a")).toBe(true);
    expect(limiter.blocked("b")).toBe(false);
    limiter.reset("a");
    expect(limiter.blocked("a")).toBe(false);
  });
});

describe("clientIp", () => {
  it("nimmt den vom Proxy angehängten rechten Eintrag", () => {
    const request = new Request("http://x", {
      headers: { "x-forwarded-for": "1.2.3.4, 10.0.0.7" },
    });
    expect(clientIp(request)).toBe("10.0.0.7");
    expect(clientIp(new Request("http://x"))).toBe("local");
  });

  it("zählt mit Cloudflare davor zwei Proxys von rechts", () => {
    const request = new Request("http://x", {
      headers: { "x-forwarded-for": "6.6.6.6, 1.2.3.4, 172.70.0.1" },
    });
    expect(clientIp(request, 2)).toBe("1.2.3.4");
    const short = new Request("http://x", {
      headers: { "x-forwarded-for": "1.2.3.4" },
    });
    expect(clientIp(short, 2)).toBe("1.2.3.4");
  });

  it("liest TRUSTED_PROXY_HOPS vorsichtig", () => {
    expect(proxyHops("2")).toBe(2);
    expect(proxyHops(undefined)).toBe(1);
    expect(proxyHops("0")).toBe(1);
    expect(proxyHops("abc")).toBe(1);
  });
});
