// Regeln „App oder Host → Projekt“ aus Bestätigungen in Erfassen.

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { TrackingError } from "@/lib/tracking/errors";
import {
  ensureProjects,
  MAX_PROJECT_PATH_CHARS,
  normalizeProjectPath,
} from "@/services/project.service";

export const captureRuleSchema = z.object({
  kind: z.enum(["app", "host"]),
  key: z.string().trim().min(1).max(300),
  projectPath: z.string().trim().min(1).max(MAX_PROJECT_PATH_CHARS),
});

export interface CaptureRuleInfo {
  id: string;
  kind: "app" | "host";
  key: string;
  projectId: string;
  projectPath: string;
}

export async function listRules(userId: string): Promise<CaptureRuleInfo[]> {
  const rows = await prisma.captureRule.findMany({
    where: { userId },
    include: { project: { select: { path: true } } },
    orderBy: [{ kind: "asc" }, { key: "asc" }],
  });
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind as "app" | "host",
    key: row.key,
    projectId: row.projectId,
    projectPath: row.project.path,
  }));
}

/** Legt die Regel an oder lenkt eine bestehende für denselben Schlüssel um. */
export async function saveRule(
  userId: string,
  input: z.infer<typeof captureRuleSchema>,
): Promise<CaptureRuleInfo> {
  const path = normalizeProjectPath(input.projectPath);
  if (!path) throw new TrackingError("Projekt fehlt", 400);
  await ensureProjects(prisma, userId, [path]);
  const project = await prisma.project.findUniqueOrThrow({
    where: { userId_path: { userId, path } },
    select: { id: true },
  });
  const row = await prisma.captureRule.upsert({
    where: {
      userId_kind_key: { userId, kind: input.kind, key: input.key },
    },
    create: {
      userId,
      kind: input.kind,
      key: input.key,
      projectId: project.id,
    },
    update: { projectId: project.id },
  });
  return {
    id: row.id,
    kind: input.kind,
    key: row.key,
    projectId: project.id,
    projectPath: path,
  };
}

export async function deleteRule(userId: string, id: string): Promise<void> {
  const { count } = await prisma.captureRule.deleteMany({
    where: { id, userId },
  });
  if (count === 0) throw new TrackingError("Regel nicht gefunden", 404);
}
