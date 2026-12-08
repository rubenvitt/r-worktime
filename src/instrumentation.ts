export async function register() {
  // Nur im Node-Server – nicht im Edge-Runtime, nicht im Build
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  // Tracing zuerst, damit Prisma und fetch von Anfang an erfasst werden.
  // Ohne OTEL_EXPORTER_OTLP_ENDPOINT ist beides ein No-op.
  const { startTelemetry } = await import("@/lib/telemetry/sdk");
  const { installConsoleBridge } = await import("@/lib/telemetry/logging");
  const { jsonLogsEnabled } = await import("@/lib/telemetry/config");
  const tracing = startTelemetry();
  installConsoleBridge({ json: jsonLogsEnabled(), recordErrors: tracing });

  // Timing-Sync-Scheduler
  if (process.env.TIMING_SYNC_SCHEDULER?.trim().toLowerCase() === "off") {
    return;
  }
  const { startTimingScheduler } = await import("@/lib/timing/scheduler");
  startTimingScheduler();
}
