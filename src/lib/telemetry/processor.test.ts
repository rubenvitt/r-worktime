import { SpanKind } from "@opentelemetry/api";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { describe, expect, it } from "vitest";
import { SanitizingSpanProcessor } from "./processor";

describe("SanitizingSpanProcessor", () => {
  it("bereinigt Spans, bevor sie exportiert werden", async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [
        new SanitizingSpanProcessor(new SimpleSpanProcessor({ exporter })),
      ],
    });
    const span = provider.getTracer("test").startSpan("GET", {
      kind: SpanKind.SERVER,
      attributes: { "http.target": "/login?callbackUrl=%2Fgeheim" },
    });
    span.recordException(new Error("siehe https://x.example/a?b=c"));
    span.setStatus({ code: 2, message: "Invalid `prisma.user.create()`" });
    span.end();
    await provider.forceFlush();

    const [exported] = exporter.getFinishedSpans();
    expect(exported.attributes["http.target"]).toBe("/login");
    expect(exported.events[0].attributes?.["exception.message"]).toBe(
      "siehe https://x.example",
    );
    expect(exported.status).toEqual({ code: 2 });
    await provider.shutdown();
  });
});
