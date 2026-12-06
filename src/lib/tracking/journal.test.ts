import { describe, expect, it } from "vitest";
import { parseJournal } from "@/lib/tracking/journal";

const FILE = `---
type: journal
date: 2026-03-10
sphere: arbeit
---

# Journal Dienstag, 10.03.2026 · arbeit

### 22:30–00:15 · Import repariert
- **Projekt:** demo-app · **Session:** \`abcd1234\` · auto
- **Kontext:** Der CSV-Import brach bei leeren Zeilen ab.
- Ursache gefunden und Test ergänzt
- 💡 **Erkenntnis:** Leere Zeilen früh filtern.
- ⏳ **Offen:** Release steht aus.

### 09:05–10:40 · Planung der Woche
- **Projekt:** demo-app · **Session:** \`efgh5678\` · final
- Aufgaben sortiert
`;

describe("parseJournal", () => {
  it("liest Datum, Sphäre und Einträge mit Projekt und Zusammenfassung", () => {
    const day = parseJournal(FILE);
    expect(day?.date).toBe("2026-03-10");
    expect(day?.sphere).toBe("arbeit");
    expect(day?.items).toHaveLength(2);
    expect(day?.items[0]).toMatchObject({
      title: "Import repariert",
      project: "demo-app",
      summary:
        "Der CSV-Import brach bei leeren Zeilen ab.\nUrsache gefunden und Test ergänzt",
    });
  });

  it("legt den Beginn auf den Vortag, wenn er nach dem Ende liegt", () => {
    const [overnight, morning] = parseJournal(FILE)?.items ?? [];
    expect(overnight.start.toISOString()).toBe("2026-03-09T21:30:00.000Z");
    expect(overnight.end.toISOString()).toBe("2026-03-09T23:15:00.000Z");
    expect(morning.start.toISOString()).toBe("2026-03-10T08:05:00.000Z");
  });

  it("verwirft Dateien ohne Datum oder Sphäre", () => {
    expect(parseJournal("# nur Text")).toBeNull();
    expect(
      parseJournal("---\ndate: 2026-03-10\nsphere: ../x\n---\n"),
    ).toBeNull();
  });
});
