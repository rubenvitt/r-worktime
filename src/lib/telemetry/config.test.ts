import { trace } from "@opentelemetry/api";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SERVICE_NAME,
  jsonLogsEnabled,
  telemetryConfig,
} from "./config";
import { startTelemetry } from "./sdk";

describe("telemetryConfig", () => {
  it("bleibt ohne OTLP-Endpunkt aus", () => {
    expect(telemetryConfig({})).toBeNull();
    expect(telemetryConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: "  " })).toBeNull();
    expect(telemetryConfig({ OTEL_SERVICE_NAME: "worktime" })).toBeNull();
  });

  it("nimmt den Service-Namen aus der Umgebung, sonst den Standard", () => {
    const endpoint = { OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel:4318" };
    expect(telemetryConfig(endpoint)).toEqual({
      serviceName: DEFAULT_SERVICE_NAME,
    });
    expect(
      telemetryConfig({ ...endpoint, OTEL_SERVICE_NAME: "worktime-test" }),
    ).toEqual({ serviceName: "worktime-test" });
  });

  it("respektiert OTEL_SDK_DISABLED", () => {
    expect(
      telemetryConfig({
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel:4318",
        OTEL_SDK_DISABLED: "true",
      }),
    ).toBeNull();
  });

  it("schaltet JSON-Logs nur ausdrücklich ein", () => {
    expect(jsonLogsEnabled({})).toBe(false);
    expect(jsonLogsEnabled({ LOG_FORMAT: "text" })).toBe(false);
    expect(jsonLogsEnabled({ LOG_FORMAT: "JSON" })).toBe(true);
  });
});

describe("startTelemetry", () => {
  it("ist ohne Endpunkt ein No-op und registriert keinen Provider", () => {
    const env: Record<string, string | undefined> = {};
    expect(startTelemetry(env)).toBe(false);
    expect(env.NEXT_OTEL_FETCH_DISABLED).toBeUndefined();
    const span = trace.getTracer("test").startSpan("probe");
    expect(span.isRecording()).toBe(false);
    span.end();
  });
});
