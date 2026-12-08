import { format } from "node:util";
import { trace } from "@opentelemetry/api";
import { recordSpanError } from "./tracing";

// Brücke zwischen console.* und Tracing. Die App loggt per console; statt
// jede Stelle umzubauen, hängt sich die Brücke einmal davor:
// - JSON (LOG_FORMAT=json): eine Zeile je Aufruf mit time, level, msg und –
//   innerhalb eines Spans – trace_id/span_id, damit Grafana von der Logzeile
//   zum Trace springt.
// - console.error mit einem Error innerhalb eines Spans hängt die Exception
//   an den Span und setzt Status `error` (Route-Handler fangen ihre Fehler
//   und antworten selbst; ohne die Brücke sähe der Trace davon nichts).

type Level = "debug" | "info" | "warn" | "error";
const METHODS: ReadonlyArray<[(keyof Console & Level) | "log", Level]> = [
  ["debug", "debug"],
  ["log", "info"],
  ["info", "info"],
  ["warn", "warn"],
  ["error", "error"],
];

const state = globalThis as unknown as { __worktimeConsoleBridge?: boolean };

export interface ConsoleBridgeOptions {
  json: boolean;
  recordErrors: boolean;
}

/** Baut die JSON-Zeile; exportiert für Tests. */
export function jsonLogLine(level: Level, args: unknown[], now = new Date()) {
  const line: Record<string, string> = {
    time: now.toISOString(),
    level,
    msg: format(...args),
  };
  const context = trace.getActiveSpan()?.spanContext();
  if (context && trace.isSpanContextValid(context)) {
    line.trace_id = context.traceId;
    line.span_id = context.spanId;
  }
  return JSON.stringify(line);
}

export function installConsoleBridge(options: ConsoleBridgeOptions): boolean {
  if (!options.json && !options.recordErrors) return false;
  if (state.__worktimeConsoleBridge) return false;
  state.__worktimeConsoleBridge = true;

  for (const [method, level] of METHODS) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      if (options.recordErrors && level === "error") {
        const span = trace.getActiveSpan();
        const error = args.find((arg) => arg instanceof Error);
        if (span?.isRecording() && error) recordSpanError(span, error);
      }
      if (options.json) {
        original(jsonLogLine(level, args));
      } else {
        original(...args);
      }
    };
  }
  return true;
}
