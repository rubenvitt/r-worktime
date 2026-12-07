// Phönix aus Zunder: Zunder schickt alle Wochen, worktime hält eine Kopie.

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { PhoenixWeek } from "@/lib/tracking/life-stats";

const count = z.number().int().min(0).max(100_000);

export const phoenixSyncSchema = z.object({
  weeks: z
    .array(
      z.object({
        week: z.string().regex(/^\d{4}-W\d{2}$/),
        steps: count,
        stepsDone: count,
        flames: count,
        flamesDone: count,
        flameMinutes: z.number().int().min(0).max(10_000_000),
      }),
    )
    .max(2000),
});

type PhoenixSync = z.infer<typeof phoenixSyncSchema>["weeks"][number];

/** Ersetzt die gespiegelten Wochen durch `weeks`. */
export async function syncZunderPhoenix(
  userId: string,
  weeks: PhoenixSync[],
): Promise<{ count: number }> {
  // Bei doppelten Wochen gilt der letzte Eintrag
  const byWeek = new Map(weeks.map((w) => [w.week, w]));
  await prisma.$transaction([
    prisma.lifePhoenixWeek.deleteMany({ where: { userId } }),
    prisma.lifePhoenixWeek.createMany({
      data: [...byWeek.values()].map((w) => ({ userId, ...w })),
    }),
  ]);
  return { count: byWeek.size };
}

export async function getPhoenixWeek(
  userId: string,
  week: string,
): Promise<PhoenixWeek | null> {
  return prisma.lifePhoenixWeek.findUnique({
    where: { userId_week: { userId, week } },
    select: {
      week: true,
      steps: true,
      stepsDone: true,
      flames: true,
      flamesDone: true,
      flameMinutes: true,
    },
  });
}
