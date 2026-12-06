/** Nur Pfade auf dieser Seite, sonst das Dashboard (kein offener Redirect). */
export function safeCallback(value: string | null | undefined): string {
  // Steuerzeichen und Backslashes entfernt bzw. deutet der URL-Parser um
  // (aus "/\t/host" wird "//host"), deshalb vorher ablehnen.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: genau die sind gemeint
  if (!value?.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(value)) {
    return "/dashboard";
  }
  const base = "http://callback.invalid";
  const url = new URL(value, base);
  if (url.origin !== base) return "/dashboard";
  return url.pathname + url.search + url.hash;
}
