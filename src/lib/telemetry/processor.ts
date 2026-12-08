import type { Context } from "@opentelemetry/api";
import type {
  ReadableSpan,
  Span,
  SpanProcessor,
} from "@opentelemetry/sdk-trace";
import {
  sanitizeAttributes,
  sanitizeEvents,
  sanitizeStatusMessage,
} from "./sanitize";

/**
 * Reicht Spans an den inneren Prozessor (Batch-Export) weiter und bereinigt
 * sie kurz vor dem Ende, solange sie noch veränderbar sind.
 */
export class SanitizingSpanProcessor implements SpanProcessor {
  constructor(private readonly inner: SpanProcessor) {}

  onStart(span: Span, parentContext: Context): void {
    this.inner.onStart(span, parentContext);
  }

  onEnding(span: Span): void {
    // Die Attribute sind ein einfaches Objekt; löschen geht nur direkt.
    sanitizeAttributes(span.attributes, span.kind);
    sanitizeEvents(span.events);
    const { code, message } = span.status;
    if (message)
      span.setStatus({ code, message: sanitizeStatusMessage(message) });
    this.inner.onEnding?.(span);
  }

  onEnd(span: ReadableSpan): void {
    this.inner.onEnd(span);
  }

  forceFlush(): Promise<void> {
    return this.inner.forceFlush();
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }
}
