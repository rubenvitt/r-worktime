import { context, propagation, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import {
  CompositePropagator,
  W3CBaggagePropagator,
  W3CTraceContextPropagator,
} from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { UndiciInstrumentation } from "@opentelemetry/instrumentation-undici";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  AlwaysOnSampler,
  BatchSpanProcessor,
  ParentBasedSampler,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import { PrismaInstrumentation } from "@prisma/instrumentation";
import { telemetryConfig } from "./config";
import { SanitizingSpanProcessor } from "./processor";

// OpenTelemetry für den Node-Server (aufgerufen aus src/instrumentation.ts).
// Next.js erzeugt selbst den Server-Span je Anfrage (übernimmt `traceparent`,
// setzt http.route und bei 5xx Status `error`); hier kommen Exporter,
// Propagator, Prisma-Spans und ausgehendes fetch (undici) dazu.

const SHUTDOWN_TIMEOUT_MS = 3_000;

const state = globalThis as unknown as { __worktimeTelemetry?: TracerProvider };

/** Startet das Tracing, wenn ein OTLP-Endpunkt gesetzt ist. Sonst No-op. */
export function startTelemetry(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const config = telemetryConfig(env);
  if (!config || state.__worktimeTelemetry) return false;

  // Next würde ausgehendes fetch zusätzlich als eigenen Span führen – mit
  // voller URL und ohne `traceparent` weiterzureichen. Das übernimmt undici.
  env.NEXT_OTEL_FETCH_DISABLED ??= "1";

  // Endpunkt kommt aus OTEL_EXPORTER_OTLP_(TRACES_)ENDPOINT, Pfad /v1/traces
  // hängt der Exporter selbst an.
  const exporter = new OTLPTraceExporter();
  const provider = new TracerProvider({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: config.serviceName,
    }),
    sampler: new ParentBasedSampler({ root: new AlwaysOnSampler() }),
    spanProcessors: [
      new SanitizingSpanProcessor(new BatchSpanProcessor({ exporter })),
    ],
  });

  context.setGlobalContextManager(
    new AsyncLocalStorageContextManager().enable(),
  );
  propagation.setGlobalPropagator(
    new CompositePropagator({
      propagators: [
        new W3CTraceContextPropagator(),
        new W3CBaggagePropagator(),
      ],
    }),
  );
  trace.setGlobalTracerProvider(provider);

  registerInstrumentations({
    tracerProvider: provider,
    instrumentations: [
      new PrismaInstrumentation(),
      // Nur innerhalb eines Traces; Next ruft intern fetch ohne Kontext auf.
      new UndiciInstrumentation({ requireParentforSpans: true }),
    ],
  });

  state.__worktimeTelemetry = provider;
  flushOnShutdown(provider);
  return true;
}

/**
 * Next beendet den Prozess bei SIGTERM/SIGINT selbst per process.exit().
 * Damit der letzte Batch nicht verloren geht, wartet process.exit nach
 * einem Signal kurz auf das Flushen.
 */
function flushOnShutdown(provider: TracerProvider): void {
  let flushing: Promise<void> | undefined;
  const flush = () => {
    flushing ??= Promise.race([
      provider.shutdown().catch(() => undefined),
      new Promise<void>((resolve) =>
        setTimeout(resolve, SHUTDOWN_TIMEOUT_MS).unref(),
      ),
    ]);
    return flushing;
  };

  const originalExit = process.exit.bind(process);
  let signalled = false;
  process.exit = ((code?: number | string | null) => {
    if (!signalled) return originalExit(code);
    void flush().finally(() => originalExit(code));
    return undefined as never;
  }) as typeof process.exit;

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      signalled = true;
      void flush();
    });
  }
}
