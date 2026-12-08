import { SpanKind } from "@opentelemetry/api";
import { describe, expect, it } from "vitest";
import {
  redactUrlsInText,
  sanitizeAttributes,
  sanitizeEvents,
} from "./sanitize";

describe("sanitizeAttributes", () => {
  it("ersetzt bei eingehenden Anfragen den Pfad durch das Route-Template", () => {
    const attributes = {
      "http.target": "/api/time-entries/abc123?token=geheim",
      "http.route": "/api/time-entries/[id]",
    };
    sanitizeAttributes(attributes, SpanKind.SERVER);
    expect(attributes["http.target"]).toBe("/api/time-entries/[id]");
  });

  it("entfernt ohne Route wenigstens den Query-String", () => {
    const attributes = { "http.target": "/oauth/callback?code=xyz" };
    sanitizeAttributes(attributes, SpanKind.SERVER);
    expect(attributes["http.target"]).toBe("/oauth/callback");
  });

  it("kürzt ausgehende URLs auf den Ursprung", () => {
    const attributes: Record<string, string> = {
      "url.full": "https://feed.example.org/ical/geheimes-token.ics?x=1",
      "url.path": "/ical/geheimes-token.ics",
      "url.query": "x=1",
    };
    sanitizeAttributes(attributes, SpanKind.CLIENT);
    expect(attributes).toEqual({ "url.full": "https://feed.example.org" });
  });
});

describe("sanitizeEvents", () => {
  it("nimmt URLs aus Fehlermeldungen und Prisma-Meldungen ganz heraus", () => {
    const events = [
      {
        name: "exception",
        time: [0, 0] as [number, number],
        attributes: {
          "exception.type": "TypeError",
          "exception.message": "fetch https://a.example/geheim?t=1 failed",
        },
      },
      {
        name: "exception",
        time: [0, 0] as [number, number],
        attributes: {
          "exception.type": "PrismaClientValidationError",
          "exception.message": 'create({ data: { email: "a@b.de" } })',
          "exception.stacktrace":
            'PrismaClientValidationError: email: "a@b.de"\n    at fn (x.ts:1:1)',
        },
      },
    ];
    events.push({
      name: "exception",
      time: [0, 0] as [number, number],
      attributes: {
        "exception.type": "P2010",
        "exception.message": "Invalid `prisma.$queryRaw()` invocation: …",
        "exception.stacktrace":
          "PrismaClientKnownRequestError: \nInvalid …\n    at g (y.ts:2:2)",
      },
    });
    sanitizeEvents(events);
    expect(events[2].attributes["exception.message"]).toBe(
      "PrismaClientKnownRequestError P2010",
    );
    expect(events[2].attributes["exception.stacktrace"]).toBe(
      "    at g (y.ts:2:2)",
    );
    expect(events[0].attributes["exception.message"]).toBe(
      "fetch https://a.example failed",
    );
    expect(events[1].attributes["exception.message"]).toBe(
      "PrismaClientValidationError",
    );
    expect(events[1].attributes["exception.stacktrace"]).toBe(
      "    at fn (x.ts:1:1)",
    );
  });

  it("lässt Text ohne URL unverändert", () => {
    expect(redactUrlsInText("nichts zu tun")).toBe("nichts zu tun");
  });
});
