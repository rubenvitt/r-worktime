import { type Span, SpanStatusCode, trace } from "@opentelemetry/api";

// Schlanke Helfer für eigene Spans. Ohne gestartetes SDK liefert die API
// No-op-Spans: die Helfer kosten dann praktisch nichts.

const TRACER_NAME = "worktime";

function tracer() {
  return trace.getTracer(TRACER_NAME);
}

/** Markiert einen Span als fehlgeschlagen (Event `exception`, Status `error`). */
export function recordSpanError(span: Span, error: unknown): void {
  if (error instanceof Error) {
    span.recordException(error);
  } else {
    span.recordException({ name: "Error", message: String(error) });
  }
  span.setStatus({ code: SpanStatusCode.ERROR });
}

/**
 * Wie recordSpanError, aber nur mit dem Fehlernamen – für Stellen, deren
 * Meldungen Tokens oder Feed-URLs enthalten können.
 */
export function markSpanFailed(span: Span, error: unknown): void {
  const name = error instanceof Error ? error.name : "Error";
  span.recordException({ name, message: name });
  span.setStatus({ code: SpanStatusCode.ERROR });
}

async function run<T>(span: Span, fn: (span: Span) => Promise<T>): Promise<T> {
  try {
    return await fn(span);
  } catch (error) {
    recordSpanError(span, error);
    throw error;
  } finally {
    span.end();
  }
}

/** Eigener Root-Span, etwa je Lauf eines Hintergrundjobs. */
export function withRootSpan<T>(
  name: string,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer().startActiveSpan(name, { root: true }, (span) =>
    run(span, fn),
  );
}

/** Kind-Span im aktuellen Kontext. */
export function withSpan<T>(
  name: string,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer().startActiveSpan(name, (span) => run(span, fn));
}
