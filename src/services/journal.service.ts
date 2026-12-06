// Session-Journale: hochgeladene Tagesdateien übernehmen und je Zeitraum lesen.

import { z } from "zod";
import { berlinDayStart } from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { parseJournal } from "@/lib/tracking/journal";

export const journalUploadSchema = z.object({
  files: z.array(z.string().max(200_000)).min(1).max(60),
});

export interface JournalView {
  start: Date;
  end: Date;
  title: string;
  project: string | null;
  summary: string;
}

/** Jede Datei ersetzt die Einträge ihres Tags und ihrer Sphäre. */
export async function importJournalFiles(
  userId: string,
  files: string[],
): Promise<{ days: number; entries: number; skipped: number }> {
  const days = files.map(parseJournal);
  const valid = days.filter((day) => day !== null);
  await prisma.$transaction(
    valid.flatMap((day) => [
      prisma.journalEntry.deleteMany({
        where: { userId, date: berlinDayStart(day.date), sphere: day.sphere },
      }),
      prisma.journalEntry.createMany({
        data: day.items.map((item) => ({
          ...item,
          userId,
          date: berlinDayStart(day.date),
          sphere: day.sphere,
        })),
      }),
    ]),
  );
  return {
    days: valid.length,
    entries: valid.reduce((sum, day) => sum + day.items.length, 0),
    skipped: files.length - valid.length,
  };
}

/** Einträge, die den Zeitraum berühren, nach Beginn sortiert. */
export function journalBetween(
  userId: string,
  start: Date,
  end: Date,
): Promise<JournalView[]> {
  return prisma.journalEntry.findMany({
    where: { userId, start: { lt: end }, end: { gt: start } },
    select: {
      start: true,
      end: true,
      title: true,
      project: true,
      summary: true,
    },
    orderBy: { start: "asc" },
    take: 50,
  });
}
