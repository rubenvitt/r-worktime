"use client";

import { Loader2, MoreHorizontal, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Panel, PanelBody, PanelHeader } from "@/components/app/panel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatHours } from "@/lib/format";
import { PROJECT_PATH_SEPARATOR } from "@/lib/timing/project-path";
import {
  areaSections,
  type PickerArea,
  type PickerProject,
  treeRows,
} from "@/lib/tracking/project-tree";
import { cn } from "@/lib/utils";
import type {
  ReclassifyPreview,
  UpdateProjectResult,
} from "@/services/project.service";
import { ProjectDot } from "./project-picker";
import {
  type ProjectUpdateInput,
  useAreas,
  useCreateProject,
  useProjects,
  useUpdateProject,
} from "./use-tracking";

/** Gut unterscheidbar in hell und dunkel */
const COLORS = [
  "#e5484d",
  "#f76b15",
  "#ffc53d",
  "#46a758",
  "#12a594",
  "#0090ff",
  "#8e4ec6",
  "#d6409f",
  "#8d8d8d",
];

/** Radix Select erlaubt keinen leeren Wert */
const NO_PARENT = "__root__";
const NO_AREA = "__none__";

function previewText(preview: ReclassifyPreview): string {
  const part = (bucket: ReclassifyPreview["toWork"], target: string) =>
    `${bucket.count} ${bucket.count === 1 ? "Eintrag" : "Einträge"} (${formatHours(bucket.hours)} Std.) ${bucket.count === 1 ? "wird" : "werden"} ${target}`;
  return [
    preview.toWork.count > 0 && part(preview.toWork, "Arbeitszeit"),
    preview.toPersonal.count > 0 && part(preview.toPersonal, "private Zeit"),
  ]
    .filter(Boolean)
    .join(", ");
}

/** Änderung senden; wandern dadurch Einträge, erst nachfragen. */
function useProjectChange() {
  const update = useUpdateProject();
  const [pending, setPending] = useState<{
    input: ProjectUpdateInput;
    preview: ReclassifyPreview;
    onDone?: () => void;
  } | null>(null);

  function send(input: ProjectUpdateInput, onDone?: () => void) {
    update.mutate(input, {
      onSuccess: (result: UpdateProjectResult) => {
        if (result.status === "needs_confirmation") {
          setPending({ input, preview: result.preview, onDone });
          return;
        }
        const moved = previewText(result.moved);
        toast.success(
          moved ? `Projekt gespeichert: ${moved}` : "Projekt gespeichert",
        );
        setPending(null);
        onDone?.();
      },
      onError: (error) => toast.error(error.message),
    });
  }

  const confirmDialog = (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => !open && setPending(null)}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Einträge umsortieren?</AlertDialogTitle>
          <AlertDialogDescription>
            {pending && previewText(pending.preview)}. Überstundensaldo und
            Stundenzettel ändern sich entsprechend.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Abbrechen</AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              if (pending)
                send({ ...pending.input, confirm: true }, pending.onDone);
            }}
            disabled={update.isPending}
          >
            {update.isPending && (
              <Loader2 className="animate-spin" aria-hidden="true" />
            )}
            Umsortieren
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { send, isPending: update.isPending, confirmDialog };
}

type EditTarget =
  | { mode: "edit"; project: PickerProject }
  | { mode: "create"; parent: PickerProject | null };

function ProjectDialog({
  target,
  projects,
  allProjects,
  areas,
  onClose,
  change,
}: {
  target: EditTarget;
  /** Wählbare Eltern: ohne archivierte */
  projects: PickerProject[];
  /** Mit archivierten: auch ein archivierter Elternteil vererbt seinen Bereich */
  allProjects: PickerProject[];
  areas: PickerArea[];
  onClose: () => void;
  change: ReturnType<typeof useProjectChange>;
}) {
  const create = useCreateProject();
  const editing = target.mode === "edit" ? target.project : null;
  const [name, setName] = useState(editing?.name ?? "");
  const [parentId, setParentId] = useState<string | null>(
    editing
      ? editing.parentId
      : target.mode === "create"
        ? (target.parent?.id ?? null)
        : null,
  );
  const [color, setColor] = useState<string | null>(editing?.color ?? null);
  // Nur der eigene Bereich: null heißt erben, nie den geerbten festschreiben
  const [areaId, setAreaId] = useState<string | null>(
    editing?.ownAreaId ?? null,
  );
  // Archivierte Bereiche nur, wenn das Projekt schon dort liegt
  const areaOptions = areas.filter(
    (area) => !area.archived || area.id === editing?.ownAreaId,
  );
  const inheritedArea = areas.find(
    (area) => area.id === allProjects.find((p) => p.id === parentId)?.areaId,
  );

  // Nicht unter sich selbst oder die eigenen Unterprojekte
  const parents = treeRows(projects).filter(
    ({ project }) =>
      !editing ||
      !(
        project.path === editing.path ||
        project.path.startsWith(editing.path + PROJECT_PATH_SEPARATOR)
      ),
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    if (editing) {
      change.send(
        {
          id: editing.id,
          ...(name.trim() !== editing.name && { name }),
          ...(parentId !== editing.parentId && { parentId }),
          ...(color !== editing.color && { color }),
          ...(areaId !== editing.ownAreaId && { areaId }),
        },
        onClose,
      );
    } else {
      create.mutate(
        { name, parentId, color, areaId },
        {
          onSuccess: (project) => {
            toast.success(`Projekt „${project.name}“ angelegt`);
            onClose();
          },
          onError: (error) => toast.error(error.message),
        },
      );
    }
  }

  const busy = change.isPending || create.isPending;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {editing ? "Projekt bearbeiten" : "Neues Projekt"}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? "Umbenennen und Verschieben ändern den Projektpfad aller Einträge."
              : "Unterprojekte erben, ob sie Arbeit oder privat sind."}
          </DialogDescription>
        </DialogHeader>
        <form id="project-form" className="space-y-4" onSubmit={submit}>
          <div className="space-y-2">
            <Label htmlFor="project-name">Name</Label>
            <Input
              id="project-name"
              value={name}
              autoFocus
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="project-parent">Liegt unter</Label>
            <Select
              value={parentId ?? NO_PARENT}
              onValueChange={(value) =>
                setParentId(value === NO_PARENT ? null : value)
              }
            >
              <SelectTrigger id="project-parent" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_PARENT}>Oberste Ebene</SelectItem>
                {parents.map(({ project }) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.path}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {areaOptions.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="project-area">Lebensbereich</Label>
              <Select
                value={areaId ?? NO_AREA}
                onValueChange={(value) =>
                  setAreaId(value === NO_AREA ? null : value)
                }
              >
                <SelectTrigger id="project-area" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_AREA}>
                    {inheritedArea
                      ? `Wie darüber: ${inheritedArea.name}`
                      : "Ohne Bereich"}
                  </SelectItem>
                  {areaOptions.map((area) => (
                    <SelectItem key={area.id} value={area.id}>
                      {area.name}
                      {area.archived && " (archiviert)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Farbe</legend>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={color === null}
                aria-label="Keine Farbe"
                onClick={() => setColor(null)}
                className={cn(
                  "size-7 rounded-full border-2 border-dashed",
                  color === null && "ring-2 ring-ring ring-offset-2",
                )}
              />
              {COLORS.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  aria-pressed={color === swatch}
                  aria-label={`Farbe ${swatch}`}
                  onClick={() => setColor(swatch)}
                  style={{ backgroundColor: swatch }}
                  className={cn(
                    "size-7 rounded-full",
                    color === swatch && "ring-2 ring-ring ring-offset-2",
                  )}
                />
              ))}
            </div>
          </fieldset>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Abbrechen
          </Button>
          <Button
            type="submit"
            form="project-form"
            disabled={busy || !name.trim()}
          >
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {editing ? "Speichern" : "Anlegen"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Projekte verwalten: Baum, Arbeit-Schalter, Bearbeiten, Archiv. */
export function ProjectsPanel() {
  const [showArchived, setShowArchived] = useState(false);
  // Immer mit Archiv laden: eine archivierte Arbeits-Wurzel zählt weiter
  const { data: projects = [], isPending } = useProjects({
    includeArchived: true,
  });
  const { data: areas = [] } = useAreas({ includeArchived: true });
  const change = useProjectChange();
  const [target, setTarget] = useState<EditTarget | null>(null);
  const visible = projects.filter((p) => showArchived || !p.archived);
  const sections =
    areas.length > 0
      ? areaSections(visible, areas)
      : [{ area: null, rows: treeRows(visible) }];
  const byId = new Map(projects.map((p) => [p.id, p]));

  return (
    <Panel aria-labelledby="projects-title">
      <PanelHeader
        title={<span id="projects-title">Projekte</span>}
        actions={
          <Button
            type="button"
            size="sm"
            className="h-11 sm:h-8"
            onClick={() => setTarget({ mode: "create", parent: null })}
          >
            <Plus aria-hidden="true" />
            Neues Projekt
          </Button>
        }
      />
      <PanelBody className="space-y-4">
        <p className="max-w-prose text-[13px] text-muted-foreground">
          Ein als Arbeit markiertes Projekt zählt mit allen Unterprojekten als
          Arbeitszeit und für den Saldo; alles andere ist private Zeit. Wandern
          dadurch bestehende Einträge, fragt worktime vorher nach. Den
          Lebensbereich setzt du unter „Bearbeiten“, auf jeder Ebene;
          Unterprojekte ohne eigenen Bereich erben ihn.
        </p>
        {isPending ? (
          <p className="text-sm text-muted-foreground">Lädt …</p>
        ) : (
          sections.map(({ area, rows }) => (
            <section
              key={area?.id ?? "none"}
              aria-label={area?.name ?? "Ohne Bereich"}
              className="space-y-1.5"
            >
              {areas.length > 0 && (
                <h3 className="text-[12px] font-medium tracking-wide text-muted-foreground uppercase">
                  {area ? area.name : "Ohne Bereich"}
                  {area?.archived && " (archiviert)"}
                </h3>
              )}
              <ul className="divide-y rounded-md border">
                {rows.map(({ project, depth }) => {
                  // Nächstes Projekt darüber, das als Arbeit markiert ist
                  let root = project.parentId
                    ? byId.get(project.parentId)
                    : undefined;
                  while (root && !root.work) {
                    root = root.parentId ? byId.get(root.parentId) : undefined;
                  }
                  return (
                    <li
                      key={project.id}
                      className={cn(
                        "flex min-h-11 items-center gap-2 px-3 py-1.5 text-sm",
                        project.archived && "text-muted-foreground",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        style={{ width: `${depth * 1.25}rem` }}
                        className="shrink-0"
                      />
                      <ProjectDot color={project.color} />
                      <span className="min-w-0 flex-1 truncate">
                        {/* Oben im Abschnitt, aber mit Elternprojekt: Pfad davor zeigen */}
                        {depth === 0 && project.parentId ? (
                          <span className="text-muted-foreground">
                            {project.path.slice(0, -project.name.length)}
                          </span>
                        ) : null}
                        {project.name}
                        {project.archived && " (archiviert)"}
                      </span>
                      {root ? (
                        <span className="text-[12px] text-muted-foreground">
                          Arbeit über {root.name}
                        </span>
                      ) : (
                        <Switch
                          checked={project.work}
                          disabled={change.isPending}
                          aria-label={`${project.name} ist Arbeit`}
                          onCheckedChange={(work) =>
                            change.send({ id: project.id, work })
                          }
                        />
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-11 sm:size-8"
                            aria-label={`Aktionen für ${project.name}`}
                          >
                            <MoreHorizontal aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onSelect={() =>
                              setTarget({ mode: "edit", project })
                            }
                          >
                            Bearbeiten …
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              setTarget({ mode: "create", parent: project })
                            }
                          >
                            Unterprojekt anlegen …
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() =>
                              change.send({
                                id: project.id,
                                archived: !project.archived,
                              })
                            }
                          >
                            {project.archived
                              ? "Wiederherstellen"
                              : "Archivieren"}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
        <div className="flex items-center gap-2">
          <Switch
            id="projects-archived"
            checked={showArchived}
            onCheckedChange={setShowArchived}
          />
          <Label htmlFor="projects-archived" className="font-normal">
            Archivierte zeigen
          </Label>
        </div>
      </PanelBody>
      {target && (
        <ProjectDialog
          target={target}
          projects={projects.filter((p) => !p.archived)}
          allProjects={projects}
          areas={areas}
          onClose={() => setTarget(null)}
          change={change}
        />
      )}
      {change.confirmDialog}
    </Panel>
  );
}
