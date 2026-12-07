// Lebensbereiche. Quelle ist Zunder: es schickt die vollständige Liste,
// worktime gleicht über zunderAreaId ab. Wurzelprojekte verweisen auf einen
// Bereich (projects.areaId).

import type { LifeArea } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { areaOfPath } from "@/lib/tracking/project-tree";
import { projectAreas } from "@/services/project.service";

export interface LifeAreaInfo {
  id: string;
  name: string;
  color: string | null;
  sort: number;
  zunderAreaId: string | null;
  archived: boolean;
}

export interface ZunderArea {
  zunderAreaId: string;
  name: string;
  sort: number;
  archived: boolean;
}

function toInfo(area: LifeArea): LifeAreaInfo {
  return {
    id: area.id,
    name: area.name,
    color: area.color,
    sort: area.sort,
    zunderAreaId: area.zunderAreaId,
    archived: area.archivedAt !== null,
  };
}

export async function listAreas(
  userId: string,
  { includeArchived = false } = {},
): Promise<LifeAreaInfo[]> {
  const areas = await prisma.lifeArea.findMany({
    where: { userId, ...(includeArchived ? {} : { archivedAt: null }) },
    orderBy: [{ sort: "asc" }, { name: "asc" }],
  });
  return areas.map(toInfo);
}

/**
 * Übernimmt die Bereiche aus Zunder. Die Liste ist vollständig: fehlende
 * Zunder-Bereiche werden archiviert (Projekte behalten den Verweis), lokale
 * Bereiche ohne zunderAreaId bleiben unberührt. Idempotent.
 */
export async function syncZunderAreas(
  userId: string,
  areas: ZunderArea[],
): Promise<LifeAreaInfo[]> {
  // Bei doppelten IDs gilt der letzte Eintrag
  const byId = new Map(areas.map((area) => [area.zunderAreaId, area]));
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const existing = await tx.lifeArea.findMany({
      where: { userId, zunderAreaId: { not: null } },
    });
    const known = new Map(existing.map((a) => [a.zunderAreaId, a]));
    for (const area of byId.values()) {
      const current = known.get(area.zunderAreaId);
      const archivedAt = area.archived ? (current?.archivedAt ?? now) : null;
      if (current) {
        await tx.lifeArea.update({
          where: { id: current.id },
          data: { name: area.name, sort: area.sort, archivedAt },
        });
      } else {
        await tx.lifeArea.create({
          data: {
            userId,
            zunderAreaId: area.zunderAreaId,
            name: area.name,
            sort: area.sort,
            archivedAt,
          },
        });
      }
    }
    const missing = existing
      .filter((a) => !byId.has(a.zunderAreaId as string) && !a.archivedAt)
      .map((a) => a.id);
    if (missing.length > 0) {
      await tx.lifeArea.updateMany({
        where: { id: { in: missing } },
        data: { archivedAt: now },
      });
    }
  });
  return listAreas(userId, { includeArchived: true });
}

/** Name des Lebensbereichs je Projektpfad (geerbt, archivierte eingeschlossen), sonst null. */
export async function areaNameResolver(userId: string) {
  const [areas, list] = await Promise.all([
    projectAreas(prisma, userId),
    listAreas(userId, { includeArchived: true }),
  ]);
  const names = new Map(list.map((area) => [area.id, area.name]));
  return (path: string | null) => {
    const id = areaOfPath(path, areas);
    return id ? (names.get(id) ?? null) : null;
  };
}
