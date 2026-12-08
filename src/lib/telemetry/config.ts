// Konfiguration der Telemetrie aus der Umgebung. Ohne OTLP-Endpunkt bleibt
// alles aus: lokale Entwicklung, Tests, CI und fremde Installationen senden
// nichts und verhalten sich wie vorher.

export const DEFAULT_SERVICE_NAME = "worktime";

export interface TelemetryConfig {
  serviceName: string;
}

type Env = Record<string, string | undefined>;

function filled(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** `null`, wenn kein OTLP-Endpunkt gesetzt ist – dann startet kein Exporter. */
export function telemetryConfig(
  env: Env = process.env,
): TelemetryConfig | null {
  const endpoint =
    filled(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) ??
    filled(env.OTEL_EXPORTER_OTLP_ENDPOINT);
  if (!endpoint) return null;
  if (filled(env.OTEL_SDK_DISABLED)?.toLowerCase() === "true") return null;
  return {
    serviceName: filled(env.OTEL_SERVICE_NAME) ?? DEFAULT_SERVICE_NAME,
  };
}

/** Logzeilen als JSON (`LOG_FORMAT=json`), sonst Text wie bisher. */
export function jsonLogsEnabled(env: Env = process.env): boolean {
  return filled(env.LOG_FORMAT)?.toLowerCase() === "json";
}
