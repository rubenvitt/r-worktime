import { type Attributes, SpanKind } from "@opentelemetry/api";
import type { TimedEvent } from "@opentelemetry/sdk-trace";

// Datenschutz für Span-Attribute: keine Query-Strings (OAuth-Codes, Tokens,
// IDs), Pfade eingehender Anfragen möglichst als Route-Template, ausgehende
// URLs nur mit Ursprung (der Kalender-Feed trägt sein Geheimnis im Pfad).

const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;

function withoutQuery(value: string): string {
  const cut = value.search(/[?#]/);
  return cut === -1 ? value : value.slice(0, cut);
}

function originOf(value: string): string {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}`;
  } catch {
    return "[redacted]";
  }
}

/** Ersetzt jede URL im Text durch ihren Ursprung (Fehlermeldungen, Stacks). */
export function redactUrlsInText(text: string): string {
  return text.replace(URL_PATTERN, (match) => originOf(match));
}

/**
 * Bereinigt Attribute an Ort und Stelle. `kind` entscheidet, ob URLs auf
 * den Ursprung gekürzt werden (ausgehend) oder nur den Query-String
 * verlieren (eingehend).
 */
export function sanitizeAttributes(
  attributes: Attributes,
  kind: SpanKind,
): void {
  const route = attributes["http.route"];
  const outgoing = kind === SpanKind.CLIENT;

  delete attributes["url.query"];

  for (const key of ["http.target", "url.path"]) {
    const value = attributes[key];
    if (typeof value !== "string") continue;
    if (outgoing) {
      delete attributes[key];
    } else {
      attributes[key] =
        typeof route === "string" && route ? route : withoutQuery(value);
    }
  }

  for (const key of ["url.full", "http.url"]) {
    const value = attributes[key];
    if (typeof value !== "string") continue;
    attributes[key] = outgoing ? originOf(value) : withoutQuery(value);
  }
}

const PRISMA_CODE = /^P\d{4}$/;

function onlyStackFrames(stack: string): string {
  return stack
    .split("\n")
    .filter((line) => line.trimStart().startsWith("at "))
    .join("\n");
}

/**
 * Bereinigt Exception-Events: URLs auf den Ursprung, und bei Prisma-Fehlern
 * weder Meldung noch Stack-Kopf – deren Meldungen zitieren die Abfrage
 * samt Werten.
 */
export function sanitizeEvents(events: TimedEvent[]): void {
  for (const event of events) {
    const attributes = event.attributes;
    if (event.name !== "exception" || !attributes) continue;
    const type = String(attributes["exception.type"] ?? "");
    const stack = attributes["exception.stacktrace"];
    // recordException nimmt `code` als Typ, wenn vorhanden (Prisma: P2010).
    const stackName =
      typeof stack === "string" ? (/^(Prisma\w*)/.exec(stack)?.[1] ?? "") : "";
    if (type.startsWith("Prisma") || PRISMA_CODE.test(type) || stackName) {
      attributes["exception.message"] = [stackName, type]
        .filter((part, index, all) => part && all.indexOf(part) === index)
        .join(" ");
      if (typeof stack === "string") {
        attributes["exception.stacktrace"] = onlyStackFrames(stack);
      }
    }
    for (const key of ["exception.message", "exception.stacktrace"]) {
      const value = attributes[key];
      if (typeof value === "string") attributes[key] = redactUrlsInText(value);
    }
  }
}

/**
 * Status-Meldung eines Spans (Next übernimmt dort die Fehlermeldung):
 * URLs gekürzt, Prisma-Meldungen ganz weg.
 */
export function sanitizeStatusMessage(
  message: string | undefined,
): string | undefined {
  if (!message) return message;
  if (/prisma/i.test(message)) return undefined;
  return redactUrlsInText(message);
}
