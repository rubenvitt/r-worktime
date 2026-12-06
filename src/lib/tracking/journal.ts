// Session-Journale von Claude Code (Tagesdateien `<sphäre>/JJJJ-MM-TT.md`):
// je Session eine Überschrift „### 09:00–10:30 · Titel“ mit Projekt, Kontext
// und Stichpunkten. Ein Client (Vault Cockpit) schickt die Dateien, der Server zerlegt sie.

import { berlinWallClock } from "@/lib/absence-range";
import { isDateKey, shiftDateKey } from "@/lib/dates";

export interface JournalItem {
  start: Date;
  end: Date;
  title: string;
  project: string | null;
  /** Kontext und Stichpunkte, für Anzeige und KI-Vorschlag */
  summary: string;
}

export interface JournalDay {
  date: string;
  sphere: string;
  items: JournalItem[];
}

const HEADING =
  /^###\s+(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})\s*·\s*(.+)$/;
const MAX_SUMMARY = 1000;
// Mehr Sessions hat kein Tag; schützt Datenbank und Prompt vor kaputten Dateien
const MAX_ITEMS = 200;

function frontmatter(markdown: string): Record<string, string> {
  const match = markdown.match(/^---\n([\s\S]*?)\n---/);
  const fields: Record<string, string> = {};
  for (const line of match?.[1].split("\n") ?? []) {
    const [key, ...rest] = line.split(":");
    if (rest.length) fields[key.trim()] = rest.join(":").trim();
  }
  return fields;
}

/** Text eines Stichpunkts ohne „- “ und ohne Fettschrift. */
function plain(line: string): string {
  return line
    .replace(/^-\s+/, "")
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .trim();
}

/**
 * Zerlegt eine Tagesdatei, null ohne gültiges Datum oder Sphäre. Die Datei
 * gehört zum Tag, an dem die Session endete: Liegt der Beginn nach dem Ende
 * (21:59–00:13), begann sie am Vortag.
 */
export function parseJournal(markdown: string): JournalDay | null {
  const text = markdown.replace(/\r\n/g, "\n");
  const meta = frontmatter(text);
  const date = meta.date;
  const sphere = meta.sphere;
  if (!date || !isDateKey(date) || !sphere || !/^[a-z]{1,20}$/.test(sphere)) {
    return null;
  }

  const items: JournalItem[] = [];
  let current: (JournalItem & { lines: string[] }) | null = null;
  const finish = () => {
    if (!current) return;
    const { lines, ...item } = current;
    items.push({ ...item, summary: lines.join("\n").slice(0, MAX_SUMMARY) });
    current = null;
  };

  for (const line of text.split("\n")) {
    const heading = line.match(HEADING);
    if (heading) {
      finish();
      const [, sh, sm, eh, em, title] = heading;
      const startMinutes = Number(sh) * 60 + Number(sm);
      const endMinutes = Number(eh) * 60 + Number(em);
      const startDay =
        startMinutes > endMinutes ? shiftDateKey(date, -1) : date;
      current = {
        start: berlinWallClock(startDay, Number(sh), Number(sm)),
        end: berlinWallClock(date, Number(eh), Number(em)),
        title: title.trim().slice(0, 200),
        project: null,
        summary: "",
        lines: [],
      };
      continue;
    }
    if (!current || !line.startsWith("- ")) continue;
    const content = plain(line);
    if (content.startsWith("Projekt:")) {
      current.project =
        content
          .replace(/^Projekt:\s*/, "")
          .split(" · ")[0]
          .trim() || null;
    } else if (content.startsWith("Kontext:")) {
      current.lines.push(content.replace(/^Kontext:\s*/, ""));
    } else if (!/^(💡|⏳)/.test(content)) {
      // Erkenntnis und Offenes sagen nichts darüber, was in der Zeit lief
      current.lines.push(content);
    }
  }
  finish();
  return { date, sphere, items: items.slice(0, MAX_ITEMS) };
}
