import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { jsonLogLine } from "./logging";

const NOW = new Date("2026-12-08T10:00:00.000Z");

describe("jsonLogLine", () => {
  beforeAll(() => {
    context.setGlobalContextManager(
      new AsyncLocalStorageContextManager().enable(),
    );
  });
  afterAll(() => {
    context.disable();
  });

  it("schreibt ohne Span nur Zeit, Level und Meldung", () => {
    expect(JSON.parse(jsonLogLine("info", ["a %s", "b", 1], NOW))).toEqual({
      time: "2026-12-08T10:00:00.000Z",
      level: "info",
      msg: "a b 1",
    });
  });

  it("hängt innerhalb eines Spans trace_id und span_id an", () => {
    const spanContext = {
      traceId: "0af7651916cd43dd8448eb211c80319c",
      spanId: "b7ad6b7169203331",
      traceFlags: 1,
    };
    const ctx = trace.setSpanContext(context.active(), spanContext);
    const line = context.with(ctx, () =>
      jsonLogLine("error", ["mehr-\nzeilig"], NOW),
    );
    expect(line).toContain('"trace_id":"0af7651916cd43dd8448eb211c80319c"');
    expect(JSON.parse(line)).toMatchObject({
      level: "error",
      span_id: spanContext.spanId,
    });
    expect(line).not.toContain("\n");
  });
});
