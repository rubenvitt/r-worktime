// Ziele aus Zunder: Zunder schickt die ganze Liste, worktime hält eine Kopie.

import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { GoalMirror } from "@/lib/tracking/life-stats";

const ISO_WEEK = /^\d{4}-W\d{2}$/;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export const goalSyncSchema = z.object({
  goals: z
    .array(
      z.object({
        zunderGoalId: z.string().min(1).max(100),
        name: z.string().trim().min(1).max(500),
        emoji: z.string().max(50).nullable().default(null),
        lead: z.string().max(2000).nullable().default(null),
        leadPerWeek: z.number().int().min(1).max(99).nullable().default(null),
        state: z.enum(["active", "closed"]),
        startsOn: z.string().regex(DATE_KEY).nullable().default(null),
        endsOn: z.string().regex(DATE_KEY).nullable().default(null),
        rank: z.string().max(200).nullable().default(null),
        projects: z.array(z.string().max(500)).max(50).default([]),
        doneByWeek: z
          .record(z.string().regex(ISO_WEEK), z.number().int().min(0))
          .default({}),
      }),
    )
    .max(500),
});

type GoalSync = z.infer<typeof goalSyncSchema>["goals"][number];

/** Ersetzt die gespiegelten Ziele durch `goals`; fehlende sind in Zunder gelöscht. */
export async function syncZunderGoals(
  userId: string,
  goals: GoalSync[],
): Promise<{ count: number }> {
  // Bei doppelten IDs gilt der letzte Eintrag
  const byId = new Map(goals.map((goal) => [goal.zunderGoalId, goal]));
  await prisma.$transaction(async (tx) => {
    await tx.lifeGoal.deleteMany({
      where: { userId, zunderGoalId: { notIn: [...byId.keys()] } },
    });
    for (const { zunderGoalId, doneByWeek, ...goal } of byId.values()) {
      const data = {
        ...goal,
        doneByWeek: doneByWeek as Prisma.InputJsonObject,
      };
      await tx.lifeGoal.upsert({
        where: { userId_zunderGoalId: { userId, zunderGoalId } },
        create: { userId, zunderGoalId, ...data },
        update: data,
      });
    }
  });
  return { count: byId.size };
}

export async function listGoals(userId: string): Promise<GoalMirror[]> {
  const rows = await prisma.lifeGoal.findMany({ where: { userId } });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    emoji: row.emoji,
    lead: row.lead,
    leadPerWeek: row.leadPerWeek,
    state: row.state,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    rank: row.rank,
    projects: row.projects,
    doneByWeek: row.doneByWeek as Record<string, number>,
  }));
}
