import { prisma } from "@/lib/prisma";
import { DEFAULT_WORK_PROJECT_ROOTS } from "@/lib/tracking/classify";

/**
 * Arbeits-Wurzeln (Einstellungen → Erfassung): Pfade darunter sind Arbeit,
 * alles andere privat. Gilt für eigene Einträge und den Timing-Sync gleich.
 */
export async function getWorkRoots(userId: string): Promise<string[]> {
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { workProjectRoots: true },
  });
  return settings?.workProjectRoots?.length
    ? settings.workProjectRoots
    : DEFAULT_WORK_PROJECT_ROOTS;
}
