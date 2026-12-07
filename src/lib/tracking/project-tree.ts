// Baum, Suche und Anlegen für den Projekt-Picker. Ohne React, damit testbar.

import {
  joinTitleChain,
  PROJECT_PATH_SEPARATOR,
} from "@/lib/timing/project-path";
import type { EntryKind } from "@/lib/tracking/classify";

export interface PickerProject {
  id: string;
  parentId: string | null;
  name: string;
  path: string;
  kind: EntryKind;
  work: boolean;
  color: string | null;
  archived: boolean;
  lastUsedAt: string | null;
  /** Wirksamer Lebensbereich: eigener oder der des nächsten Vorfahren */
  areaId: string | null;
  /** Am Projekt selbst gesetzter Bereich; null = erbt */
  ownAreaId: string | null;
}

/**
 * Bereich eines Pfads: der des tiefsten Projekts auf dem Pfad, das einen hat.
 * `areas` bildet Projektpfad → Bereichs-ID ab; geht auch für Pfade ohne Projekt.
 */
export function areaOfPath(
  path: string | null,
  areas: ReadonlyMap<string, string>,
): string | null {
  if (!path) return null;
  const segments = path.split(PROJECT_PATH_SEPARATOR);
  for (let n = segments.length; n > 0; n--) {
    const area = areas.get(segments.slice(0, n).join(PROJECT_PATH_SEPARATOR));
    if (area) return area;
  }
  return null;
}

export interface TreeRow {
  project: PickerProject;
  depth: number;
}

/** Projekte in Baumreihenfolge (Eltern vor Kindern, Geschwister nach Name). */
export function treeRows(projects: PickerProject[]): TreeRow[] {
  const children = new Map<string | null, PickerProject[]>();
  const ids = new Set(projects.map((p) => p.id));
  for (const project of projects) {
    // Eltern ausgeblendet (archiviert): als Wurzel zeigen
    const parent =
      project.parentId && ids.has(project.parentId) ? project.parentId : null;
    const list = children.get(parent) ?? [];
    list.push(project);
    children.set(parent, list);
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name, "de"));
  }
  const rows: TreeRow[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const project of children.get(parent) ?? []) {
      rows.push({ project, depth });
      walk(project.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

/** Lebensbereich, wie Picker und Verwaltung ihn brauchen */
export interface PickerArea {
  id: string;
  name: string;
  sort: number;
  archived: boolean;
}

export interface AreaSection {
  /** null = Projekte ohne Bereich */
  area: PickerArea | null;
  rows: TreeRow[];
}

/**
 * Baum nach Lebensbereich: je Bereich (Reihenfolge wie in Zunder) die
 * Projekte darunter, zuletzt „ohne Bereich“. Leere Abschnitte fallen weg.
 * Je Abschnitt ein eigener Baum: Ein Unterprojekt mit eigenem Bereich steht
 * dort oben, sein Elternprojekt bleibt im Abschnitt des Elternbereichs.
 */
export function areaSections(
  projects: PickerProject[],
  areas: PickerArea[],
): AreaSection[] {
  const known = new Map(areas.map((area) => [area.id, area]));
  const sections = [...areas]
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, "de"))
    .map((area) => ({
      area: area as PickerArea | null,
      rows: treeRows(projects.filter((p) => p.areaId === area.id)),
    }));
  sections.push({
    area: null,
    rows: treeRows(projects.filter((p) => !p.areaId || !known.has(p.areaId))),
  });
  return sections.filter((section) => section.rows.length > 0);
}

/** Zuletzt benutzte Projekte, jüngstes zuerst. */
export function recentProjects(
  projects: PickerProject[],
  limit = 5,
): PickerProject[] {
  return projects
    .filter((p) => p.lastUsedAt)
    .sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""))
    .slice(0, limit);
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("de");

export interface ParsedQuery {
  /** Elternprojekt aus "Eltern / Name", null ohne Trenner */
  parent: PickerProject | null;
  /** Getippter Elternpfad, den es nicht gibt */
  unknownParent: string | null;
  /** Letztes Segment: Suchtext und Name eines neuen Projekts */
  leaf: string;
}

/** "Work / Kunden / Neu" oder "Work ▸ Kunden ▸ Neu" → Eltern + Name */
export function parseQuery(
  query: string,
  projects: PickerProject[],
): ParsedQuery {
  const segments = query.split(/[/▸>]/).map((s) => s.trim());
  const leaf = segments.pop() ?? "";
  const parentSegments = segments.filter(Boolean);
  if (parentSegments.length === 0) {
    return { parent: null, unknownParent: null, leaf };
  }
  // Voller Pfad oder dessen Ende ("kunde a" findet "Work ▸ Kunden ▸ Kunde A");
  // bei mehreren der kürzeste – das Anlegen zeigt den ganzen Pfad
  const wanted = parentSegments.map(fold);
  const parent =
    projects
      .filter((p) => {
        const segments = p.path.split(PROJECT_PATH_SEPARATOR).map(fold);
        const tail = segments.slice(-wanted.length);
        return (
          tail.length === wanted.length && tail.every((s, i) => s === wanted[i])
        );
      })
      .sort((a, b) => a.path.length - b.path.length)[0] ?? null;
  return {
    parent,
    unknownParent: parent ? null : joinTitleChain(parentSegments),
    leaf,
  };
}

/** Treffer: Name oder Pfad enthält den Suchtext; mit Eltern nur darunter. */
export function searchProjects(
  projects: PickerProject[],
  parsed: ParsedQuery,
): PickerProject[] {
  const needle = fold(parsed.leaf);
  const prefix = parsed.parent
    ? parsed.parent.path + PROJECT_PATH_SEPARATOR
    : null;
  const hits = projects.filter((project) => {
    if (prefix && !project.path.startsWith(prefix)) return false;
    if (!needle) return true;
    const scope = prefix ? project.path.slice(prefix.length) : project.path;
    return fold(scope).includes(needle);
  });
  // Name beginnt mit dem Suchtext zuerst, sonst Baumreihenfolge
  const order = new Map(
    treeRows(projects).map((row, i) => [row.project.id, i]),
  );
  const rank = (p: PickerProject) =>
    needle && fold(p.name).startsWith(needle) ? 0 : 1;
  return hits.sort(
    (a, b) =>
      rank(a) - rank(b) || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  );
}

/** Pfad, der beim Anlegen entstünde, oder null, wenn es nichts anzulegen gibt. */
export function creatablePath(
  parsed: ParsedQuery,
  projects: PickerProject[],
): string | null {
  const name = parsed.leaf.trim();
  if (!name || parsed.unknownParent) return null;
  const path = parsed.parent
    ? parsed.parent.path + PROJECT_PATH_SEPARATOR + name
    : name;
  const exists = projects.some((p) => fold(p.path) === fold(path));
  return exists ? null : path;
}
