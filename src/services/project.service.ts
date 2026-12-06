// Projekte als Baum. Einträge verweisen weiter über projectPath auf ihr
// Projekt; Umbenennen und Verschieben ziehen die Pfade der Einträge mit.

import {
  EntrySource,
  EntryType,
  type Prisma,
  type Project,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TimingApiTimeEntry } from "@/lib/timing/client";
import {
  joinTitleChain,
  matchesProjectRoot,
  PROJECT_PATH_SEPARATOR,
  splitProjectPath,
} from "@/lib/timing/project-path";
import {
  classifyProjectPath,
  DEFAULT_WORK_PROJECT_ROOTS,
  type EntryKind,
  joinDescription,
} from "@/lib/tracking/classify";
import { TrackingError } from "@/lib/tracking/errors";
import type { PickerProject } from "@/lib/tracking/project-tree";
import { overtimeService } from "@/services/overtime.service";

type Db = Prisma.TransactionClient | typeof prisma;

/** Wie Zunder und die Timing-Einstellungen */
export const MAX_PROJECT_PATH_CHARS = 500;

/** Projekt wie Picker, MCP und KI-Vorschlag es sehen */
export type ProjectInfo = PickerProject;

export function normalizeProjectPath(path: string): string {
  return joinTitleChain(splitProjectPath(path));
}

/** Alle Stufen eines Pfads: "A ▸ B ▸ C" → ["A", "A ▸ B", "A ▸ B ▸ C"] */
function prefixes(path: string): string[] {
  const segments = splitProjectPath(path);
  return segments.map((_, i) => joinTitleChain(segments.slice(0, i + 1)));
}

/** Pfad ist das Projekt selbst oder liegt darunter */
function inSubtree(path: string, root: string): boolean {
  return path === root || path.startsWith(root + PROJECT_PATH_SEPARATOR);
}

function subtreeWhere(root: string) {
  return {
    OR: [
      { projectPath: root },
      { projectPath: { startsWith: root + PROJECT_PATH_SEPARATOR } },
    ],
  };
}

function validName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new TrackingError("Der Name darf nicht leer sein", 400);
  if (trimmed.includes("▸")) {
    throw new TrackingError("Der Name darf kein „▸“ enthalten", 400);
  }
  return trimmed;
}

function checkPathLength(path: string) {
  if (path.length > MAX_PROJECT_PATH_CHARS) {
    throw new TrackingError(
      `Der Projektpfad darf höchstens ${MAX_PROJECT_PATH_CHARS} Zeichen lang sein`,
      400,
    );
  }
}

/** Legt fehlende Projekte samt Zwischenstufen an. */
export async function ensureProjects(
  db: Db,
  userId: string,
  paths: Iterable<string | null | undefined>,
): Promise<void> {
  const wanted = new Set<string>();
  for (const path of paths) {
    if (path) for (const prefix of prefixes(path)) wanted.add(prefix);
  }
  if (wanted.size === 0) return;
  const existing = await db.project.findMany({
    where: { userId, path: { in: [...wanted] } },
    select: { id: true, path: true },
  });
  const idByPath = new Map(existing.map((p) => [p.path, p.id]));
  const missing = [...wanted]
    .filter((path) => !idByPath.has(path))
    .sort((a, b) => splitProjectPath(a).length - splitProjectPath(b).length);
  for (const path of missing) {
    const segments = splitProjectPath(path);
    const parentPath = joinTitleChain(segments.slice(0, -1));
    const project = await db.project.upsert({
      where: { userId_path: { userId, path } },
      update: {},
      create: {
        userId,
        path,
        name: segments[segments.length - 1],
        parentId: parentPath ? (idByPath.get(parentPath) ?? null) : null,
      },
      select: { id: true },
    });
    idByPath.set(path, project.id);
  }
}

/**
 * Arbeits-Wurzeln: Projekte, die als Arbeit markiert sind. Ohne markiertes
 * Projekt gilt "Work" – mindestens eine Wurzel gibt es immer.
 */
export async function getWorkRoots(userId: string): Promise<string[]> {
  const roots = await prisma.project.findMany({
    where: { userId, work: true },
    select: { path: true },
    orderBy: { path: "asc" },
  });
  return roots.length > 0
    ? roots.map((root) => root.path)
    : DEFAULT_WORK_PROJECT_ROOTS;
}

/** Markiert genau diese Pfade als Arbeit; bestehende Einträge bleiben, wo sie sind. */
export async function applyWorkRoots(
  db: Db,
  userId: string,
  roots: string[],
): Promise<string[]> {
  const cleaned = [...new Set(roots.map(normalizeProjectPath))].filter(Boolean);
  if (cleaned.length === 0) {
    throw new TrackingError("Mindestens eine Arbeits-Wurzel angeben", 400);
  }
  cleaned.forEach(checkPathLength);
  await ensureProjects(db, userId, cleaned);
  await db.project.updateMany({
    where: { userId, work: true, path: { notIn: cleaned } },
    data: { work: false },
  });
  await db.project.updateMany({
    where: { userId, path: { in: cleaned } },
    data: { work: true },
  });
  return cleaned;
}

export async function setWorkRoots(
  userId: string,
  roots: string[],
): Promise<string[]> {
  return prisma.$transaction((tx) => applyWorkRoots(tx, userId, roots));
}

/**
 * Projektliste für Picker, KI-Vorschlag und MCP. Pfade aus Einträgen, die
 * noch kein Projekt haben (Sync, Import, Kalender), werden dabei angelegt.
 */
export async function listProjects(
  userId: string,
  { includeArchived = false } = {},
): Promise<ProjectInfo[]> {
  const where = { userId, projectPath: { not: null } };
  const [work, personal] = await Promise.all([
    prisma.timeEntry.groupBy({
      by: ["projectPath"],
      where,
      _max: { startTime: true },
    }),
    prisma.personalEntry.groupBy({
      by: ["projectPath"],
      where,
      _max: { startTime: true },
    }),
  ]);
  const lastUsed = new Map<string, Date>();
  for (const row of [...work, ...personal]) {
    const at = row._max.startTime;
    if (!row.projectPath || !at) continue;
    const previous = lastUsed.get(row.projectPath);
    if (!previous || previous < at) lastUsed.set(row.projectPath, at);
  }
  await ensureProjects(prisma, userId, lastUsed.keys());
  // Ohne markierte Wurzel den Standard "Work" anlegen, damit Liste und Schalter stimmen
  await workRootsIn(prisma, userId);

  const [projects, roots, areas] = await Promise.all([
    prisma.project.findMany({
      where: { userId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: { path: "asc" },
    }),
    getWorkRoots(userId),
    rootAreas(prisma, userId),
  ]);
  return projects
    .sort((a, b) => a.path.localeCompare(b.path, "de"))
    .map((project) => ({
      id: project.id,
      parentId: project.parentId,
      name: project.name,
      path: project.path,
      kind: classifyProjectPath(project.path, roots).kind,
      work: project.work,
      color: project.color,
      archived: project.archivedAt !== null,
      lastUsedAt: lastUsed.get(project.path)?.toISOString() ?? null,
      areaId: areas.get(rootPath(project.path)) ?? null,
    }));
}

export function rootPath(path: string): string {
  return path.split(PROJECT_PATH_SEPARATOR)[0];
}

/** Lebensbereich je Wurzelpfad, archivierte Wurzeln eingeschlossen */
export async function rootAreas(
  db: Db,
  userId: string,
): Promise<Map<string, string>> {
  const rows = await db.project.findMany({
    where: { userId, parentId: null, areaId: { not: null } },
    select: { path: true, areaId: true },
  });
  return new Map(rows.map((row) => [row.path, row.areaId as string]));
}

export async function createProject(
  userId: string,
  input: {
    name: string;
    parentId?: string | null;
    color?: string | null;
    areaId?: string | null;
  },
): Promise<ProjectInfo> {
  const name = validName(input.name);
  if (input.areaId && input.parentId) {
    throw new TrackingError(
      "Nur oberste Projekte haben einen Lebensbereich",
      400,
    );
  }
  if (
    input.areaId &&
    !(await prisma.lifeArea.findFirst({ where: { id: input.areaId, userId } }))
  ) {
    throw new TrackingError("Lebensbereich nicht gefunden", 404);
  }
  const parent = input.parentId
    ? await prisma.project.findFirst({
        where: { id: input.parentId, userId },
      })
    : null;
  if (input.parentId && !parent) {
    throw new TrackingError("Übergeordnetes Projekt nicht gefunden", 404);
  }
  const path = parent ? parent.path + PROJECT_PATH_SEPARATOR + name : name;
  checkPathLength(path);
  const existing = await prisma.project.findUnique({
    where: { userId_path: { userId, path } },
  });
  if (existing && !existing.archivedAt) {
    throw new TrackingError("Dieses Projekt gibt es schon", 409);
  }
  // Ein archiviertes Projekt gleichen Namens kommt zurück
  const project = existing
    ? await prisma.project.update({
        where: { id: existing.id },
        data: {
          archivedAt: null,
          color: input.color ?? existing.color,
          areaId: input.areaId !== undefined ? input.areaId : existing.areaId,
        },
      })
    : await prisma.project.create({
        data: {
          userId,
          name,
          path,
          parentId: parent?.id ?? null,
          color: input.color ?? null,
          areaId: input.areaId ?? null,
        },
      });
  const areas = await rootAreas(prisma, userId);
  return toInfo(project, await getWorkRoots(userId), areas);
}

function toInfo(
  project: Project,
  roots: string[],
  areas: Map<string, string>,
): ProjectInfo {
  return {
    id: project.id,
    parentId: project.parentId,
    name: project.name,
    path: project.path,
    kind: classifyProjectPath(project.path, roots).kind,
    work: project.work,
    color: project.color,
    archived: project.archivedAt !== null,
    lastUsedAt: null,
    areaId:
      (project.parentId ? areas.get(rootPath(project.path)) : project.areaId) ??
      null,
  };
}

export interface ProjectPatch {
  name?: string;
  parentId?: string | null;
  color?: string | null;
  archived?: boolean;
  work?: boolean;
  /** Lebensbereich; nur an obersten Projekten */
  areaId?: string | null;
}

export interface ReclassifyPreview {
  toWork: { count: number; hours: number };
  toPersonal: { count: number; hours: number };
}

export type UpdateProjectResult =
  | { status: "updated"; project: ProjectInfo; moved: ReclassifyPreview }
  | { status: "needs_confirmation"; preview: ReclassifyPreview };

/**
 * Ändert ein Projekt. Wechselt dadurch Arbeit ↔ privat für bestehende
 * Einträge, kommt ohne confirm erst eine Vorschau zurück.
 */
export async function updateProject(
  userId: string,
  id: string,
  patch: ProjectPatch,
  { confirm = false } = {},
): Promise<UpdateProjectResult> {
  return prisma.$transaction(async (tx) => {
    // Vor dem Laden: legt bei neuen Konten "Work" als Arbeit an
    const oldRoots = await workRootsIn(tx, userId);
    const project = await tx.project.findFirst({ where: { id, userId } });
    if (!project) throw new TrackingError("Projekt nicht gefunden", 404);

    const oldPath = project.path;
    let newPath = oldPath;
    let parentId = project.parentId;
    const name =
      patch.name !== undefined ? validName(patch.name) : project.name;
    if (patch.parentId !== undefined && patch.parentId !== project.parentId) {
      if (patch.parentId === null) {
        parentId = null;
      } else {
        const parent = await tx.project.findFirst({
          where: { id: patch.parentId, userId },
        });
        if (!parent) {
          throw new TrackingError("Übergeordnetes Projekt nicht gefunden", 404);
        }
        if (inSubtree(parent.path, oldPath)) {
          throw new TrackingError(
            "Ein Projekt kann nicht unter sich selbst liegen",
            400,
          );
        }
        parentId = parent.id;
      }
    }
    // Nur Wurzeln tragen einen Bereich; wer unter ein Projekt wandert, erbt
    let areaId = parentId ? null : project.areaId;
    if (patch.areaId !== undefined) {
      if (parentId && patch.areaId !== null) {
        throw new TrackingError(
          "Nur oberste Projekte haben einen Lebensbereich",
          400,
        );
      }
      if (
        patch.areaId !== null &&
        !(await tx.lifeArea.findFirst({ where: { id: patch.areaId, userId } }))
      ) {
        throw new TrackingError("Lebensbereich nicht gefunden", 404);
      }
      areaId = patch.areaId;
    }
    if (name !== project.name || parentId !== project.parentId) {
      const parentPath = parentId
        ? (await tx.project.findUniqueOrThrow({ where: { id: parentId } })).path
        : null;
      newPath = parentPath ? parentPath + PROJECT_PATH_SEPARATOR + name : name;
      checkPathLength(newPath);
      const clash = await tx.project.findUnique({
        where: { userId_path: { userId, path: newPath } },
      });
      if (clash && clash.id !== id) {
        throw new TrackingError("Dieses Projekt gibt es schon", 409);
      }
    }

    if (newPath !== oldPath) {
      const subtree = await tx.project.findMany({
        where: {
          userId,
          path: { startsWith: oldPath + PROJECT_PATH_SEPARATOR },
        },
        select: { path: true },
      });
      for (const { path } of subtree) {
        checkPathLength(renamed(path, oldPath, newPath));
      }
    }

    const work = patch.work ?? project.work;
    const rootsAfter = projectedRoots(
      oldRoots,
      oldPath,
      newPath,
      project.work,
      work,
    );
    if (rootsAfter.length === 0) {
      throw new TrackingError("Mindestens ein Projekt muss Arbeit sein", 400);
    }

    // Abwesenheiten, Feiertage, Krankmeldungen wandern nicht; landeten sie
    // außerhalb der Arbeit, sortierte sie der nächste Sync still um
    const stuck = await tx.timeEntry.findMany({
      where: {
        userId,
        AND: [
          subtreeWhere(oldPath),
          {
            OR: [
              { type: { not: EntryType.WORK } },
              { absenceId: { not: null } },
              {
                source: {
                  notIn: [
                    EntrySource.MANUAL,
                    EntrySource.TIMING_SYNC,
                    EntrySource.FILE_IMPORT,
                  ],
                },
              },
            ],
          },
        ],
      },
      select: { projectPath: true },
    });
    if (
      stuck.some(
        (entry) =>
          !matchesProjectRoot(
            renamed(entry.projectPath ?? "", oldPath, newPath),
            rootsAfter,
          ),
      )
    ) {
      throw new TrackingError(
        "Das Projekt enthält Abwesenheiten, Feiertage oder Krankmeldungen und muss Arbeit bleiben",
        409,
      );
    }

    // Wer wandert? Gezählt wird mit den Pfaden nach dem Umbenennen
    const candidates = await reclassifyCandidates(tx, userId, oldPath);
    const preview = previewMoves(candidates, oldPath, newPath, rootsAfter);
    const moves = preview.toWork.count + preview.toPersonal.count;
    if (moves > 0 && !confirm) {
      return { status: "needs_confirmation" as const, preview };
    }

    if (newPath !== oldPath) {
      await renameSubtree(tx, userId, oldPath, newPath);
    }
    const updated = await tx.project.update({
      where: { id },
      data: {
        name,
        parentId,
        work,
        areaId,
        ...(patch.color !== undefined && { color: patch.color }),
        ...(patch.archived !== undefined && {
          archivedAt: patch.archived
            ? (project.archivedAt ?? new Date())
            : null,
        }),
      },
    });
    if (moves > 0) {
      await applyMoves(tx, userId, newPath, rootsAfter);
      overtimeService.invalidateCache(userId);
    }
    return {
      status: "updated" as const,
      project: toInfo(updated, rootsAfter, await rootAreas(tx, userId)),
      moved: preview,
    };
  });
}

/** Markierte Wurzeln; ohne Markierung wird der Standard "Work" angelegt. */
async function workRootsIn(db: Db, userId: string): Promise<string[]> {
  const rows = await db.project.findMany({
    where: { userId, work: true },
    select: { path: true },
  });
  if (rows.length > 0) return rows.map((row) => row.path);
  return applyWorkRoots(db, userId, DEFAULT_WORK_PROJECT_ROOTS);
}

export function renamed(
  path: string,
  oldPath: string,
  newPath: string,
): string {
  return inSubtree(path, oldPath) ? newPath + path.slice(oldPath.length) : path;
}

export function projectedRoots(
  roots: string[],
  oldPath: string,
  newPath: string,
  wasWork: boolean,
  isWork: boolean,
): string[] {
  const moved = roots
    .filter((root) => !(wasWork && root === oldPath))
    .map((root) => renamed(root, oldPath, newPath));
  if (isWork) moved.push(newPath);
  return moved.length > 0 ? [...new Set(moved)] : [];
}

export interface Candidate {
  id: string;
  table: EntryKind;
  projectPath: string;
  duration: number;
}

/**
 * Einträge im Teilbaum, die zwischen den Tabellen wandern dürfen: alle
 * privaten; bei Arbeit nur normale Arbeitszeit ohne Abwesenheit, Feiertag,
 * Krankmeldung oder Timewarp.
 */
async function reclassifyCandidates(
  db: Db,
  userId: string,
  root: string,
): Promise<Candidate[]> {
  const [work, personal] = await Promise.all([
    db.timeEntry.findMany({
      where: {
        userId,
        ...subtreeWhere(root),
        type: EntryType.WORK,
        absenceId: null,
        source: {
          in: [
            EntrySource.MANUAL,
            EntrySource.TIMING_SYNC,
            EntrySource.FILE_IMPORT,
          ],
        },
      },
      select: { id: true, projectPath: true, duration: true },
    }),
    db.personalEntry.findMany({
      where: { userId, ...subtreeWhere(root) },
      select: { id: true, projectPath: true, duration: true },
    }),
  ]);
  return [
    ...work.map((row) => ({ ...row, table: "work" as const })),
    ...personal.map((row) => ({ ...row, table: "personal" as const })),
  ].map((row) => ({
    id: row.id,
    table: row.table,
    projectPath: row.projectPath ?? "",
    duration: Number(row.duration),
  }));
}

export function previewMoves(
  candidates: Candidate[],
  oldPath: string,
  newPath: string,
  roots: string[],
): ReclassifyPreview {
  const preview: ReclassifyPreview = {
    toWork: { count: 0, hours: 0 },
    toPersonal: { count: 0, hours: 0 },
  };
  for (const entry of candidates) {
    const path = renamed(entry.projectPath, oldPath, newPath);
    const isWork = matchesProjectRoot(path, roots);
    const bucket =
      isWork && entry.table === "personal"
        ? preview.toWork
        : !isWork && entry.table === "work"
          ? preview.toPersonal
          : null;
    if (bucket) {
      bucket.count++;
      bucket.hours = Number((bucket.hours + entry.duration).toFixed(2));
    }
  }
  return preview;
}

/** Pfade im Teilbaum umschreiben: Projekte, Einträge, laufender Timer. */
async function renameSubtree(
  tx: Prisma.TransactionClient,
  userId: string,
  oldPath: string,
  newPath: string,
) {
  const subtree = await tx.project.findMany({
    where: {
      userId,
      OR: [
        { path: oldPath },
        { path: { startsWith: oldPath + PROJECT_PATH_SEPARATOR } },
      ],
    },
  });
  // Erst freiräumen, sonst stößt ein Zwischenstand an die Eindeutigkeit
  for (const project of subtree) {
    await tx.project.update({
      where: { id: project.id },
      data: { path: `__umbenennen__${project.id}` },
    });
  }
  for (const project of subtree) {
    const path = renamed(project.path, oldPath, newPath);
    const timingPaths = [
      ...new Set([...project.timingPaths, project.path]),
    ].filter((alias) => alias !== path);
    await tx.project.update({
      where: { id: project.id },
      data: { path, timingPaths },
    });
  }
  const prefix = oldPath + PROJECT_PATH_SEPARATOR;
  for (const table of ["time_entries", "personal_entries", "running_timers"]) {
    await tx.$executeRawUnsafe(
      // Längen in Postgres zählen: JavaScript zählt UTF-16-Einheiten
      `UPDATE "${table}" SET "projectPath" = $1 || substr("projectPath", char_length($2) + 1)
       WHERE "userId" = $3 AND ("projectPath" = $2 OR left("projectPath", char_length($4)) = $4)`,
      newPath,
      oldPath,
      userId,
      prefix,
    );
  }
}

/** Einträge im Teilbaum in die passende Tabelle legen (nach dem Umbenennen). */
async function applyMoves(
  tx: Prisma.TransactionClient,
  userId: string,
  root: string,
  roots: string[],
) {
  const candidates = await reclassifyCandidates(tx, userId, root);
  const toPersonal = candidates
    .filter(
      (c) => c.table === "work" && !matchesProjectRoot(c.projectPath, roots),
    )
    .map((c) => c.id);
  const toWork = candidates
    .filter(
      (c) => c.table === "personal" && matchesProjectRoot(c.projectPath, roots),
    )
    .map((c) => c.id);

  if (toPersonal.length > 0) {
    const rows = await tx.timeEntry.findMany({
      where: { userId, id: { in: toPersonal } },
    });
    await tx.timeEntry.deleteMany({
      where: { userId, id: { in: toPersonal } },
    });
    await tx.personalEntry.createMany({
      data: rows.map((row) => ({
        id: row.id,
        userId,
        date: row.date,
        startTime: row.startTime,
        endTime: row.endTime,
        duration: row.duration,
        title: row.title ?? (row.notes ? null : row.description),
        notes: row.notes,
        projectPath: row.projectPath,
        externalId: row.externalId,
        source: row.source,
      })),
    });
  }
  if (toWork.length > 0) {
    const rows = await tx.personalEntry.findMany({
      where: { userId, id: { in: toWork } },
    });
    await tx.personalEntry.deleteMany({
      where: { userId, id: { in: toWork } },
    });
    await tx.timeEntry.createMany({
      data: rows.map((row) => {
        const classification = classifyProjectPath(row.projectPath, roots);
        return {
          id: row.id,
          userId,
          date: row.date,
          startTime: row.startTime,
          endTime: row.endTime,
          duration: row.duration,
          title: row.title,
          notes: row.notes,
          description: joinDescription(row.title, row.notes),
          projectPath: row.projectPath,
          externalId: row.externalId,
          source: row.source,
          type:
            classification.kind === "work"
              ? classification.type
              : EntryType.WORK,
        };
      }),
    });
  }
}

/**
 * Timing-Pfade auf umbenannte Projekte abbilden, damit der Sync eine
 * Umbenennung in worktime nicht zurückdreht. Längster Treffer gewinnt.
 */
export async function loadTimingAliases(
  userId: string,
): Promise<(path: string) => string> {
  const projects = await prisma.project.findMany({
    where: { userId },
    select: { path: true, timingPaths: true },
  });
  const live = new Set(projects.map((project) => project.path));
  const aliases = projects
    .flatMap((project) =>
      project.timingPaths.map((alias) => ({ alias, path: project.path })),
    )
    .sort((a, b) => b.alias.length - a.alias.length);
  // Erster Schritt: Timing-Namen. Danach nur noch Ketten über Zwischenpfade,
  // die es in worktime nicht mehr gibt (A → X, später X ▸ C → X ▸ D); ein
  // erreichter lebender Pfad bleibt, sonst pendelte ein Namenstausch zurück
  return (path) => {
    let current = path;
    for (let step = 0; step < 10; step++) {
      const match = aliases.find(
        ({ alias }) =>
          inSubtree(current, alias) && (step === 0 || !live.has(alias)),
      );
      if (!match) break;
      const next = renamed(current, match.alias, match.path);
      if (next === current) break;
      current = next;
    }
    return current;
  };
}

/** Timing-Eintrag mit dem worktime-Pfad seines (umbenannten) Projekts */
export function aliasTimingEntry(
  entry: TimingApiTimeEntry,
  alias: (path: string) => string,
): TimingApiTimeEntry {
  const chain = entry.project?.title_chain;
  if (!entry.project || !chain) return entry;
  const original = joinTitleChain(chain);
  const path = alias(original);
  return path === original
    ? entry
    : {
        ...entry,
        project: { ...entry.project, title_chain: splitProjectPath(path) },
      };
}
