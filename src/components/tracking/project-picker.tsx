"use client";

import { Check, ChevronsUpDown, CornerDownRight, Plus } from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { PROJECT_PATH_SEPARATOR } from "@/lib/timing/project-path";
import {
  areaSections,
  creatablePath,
  type PickerArea,
  type PickerProject,
  parseQuery,
  recentProjects,
  searchProjects,
  treeRows,
} from "@/lib/tracking/project-tree";
import { cn } from "@/lib/utils";
import { useAreas, useCreateProject, useProjects } from "./use-tracking";

type Item =
  | { key: string; type: "none"; group: string }
  | {
      key: string;
      type: "project";
      group: string;
      project: PickerProject;
      depth: number;
    }
  | { key: string; type: "create"; group: string; path: string };

export function ProjectDot({ color }: { color: string | null }) {
  return (
    <span
      aria-hidden="true"
      className="size-2.5 shrink-0 rounded-full border"
      style={color ? { backgroundColor: color, borderColor: color } : undefined}
    />
  );
}

export function KindBadge({ kind }: { kind: PickerProject["kind"] }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded px-1.5 py-0.5 text-[11px] leading-none",
        kind === "work"
          ? "bg-positive-muted text-positive"
          : "bg-secondary text-muted-foreground",
      )}
    >
      {kind === "work" ? "Arbeit" : "Privat"}
    </span>
  );
}

/** Pfad als „Eltern ▸ Name“ mit hervorgehobenem Namen */
function PathLabel({ path }: { path: string }) {
  const cut = path.lastIndexOf(PROJECT_PATH_SEPARATOR);
  if (cut < 0) return <span className="truncate">{path}</span>;
  return (
    <span className="truncate">
      <span className="text-muted-foreground">
        {path.slice(0, cut + PROJECT_PATH_SEPARATOR.length)}
      </span>
      {path.slice(cut + PROJECT_PATH_SEPARATOR.length)}
    </span>
  );
}

function buildItems(
  projects: PickerProject[],
  query: string,
  hasValue: boolean,
  areas: PickerArea[],
): Item[] {
  const items: Item[] = [];
  if (!query.trim()) {
    if (hasValue) items.push({ key: "none", type: "none", group: "" });
    for (const project of recentProjects(projects)) {
      items.push({
        key: `recent-${project.id}`,
        type: "project",
        group: "Zuletzt benutzt",
        project,
        depth: 0,
      });
    }
    // Ohne Bereiche (kein Zunder) ein Abschnitt, sonst einer je Bereich
    const sections =
      areas.length > 0
        ? areaSections(projects, areas)
        : [{ area: null, rows: treeRows(projects) }];
    for (const { area, rows } of sections) {
      const group = area
        ? area.name
        : areas.length > 0
          ? "Ohne Bereich"
          : "Alle Projekte";
      for (const row of rows) {
        items.push({
          key: row.project.id,
          type: "project",
          group,
          project: row.project,
          depth: row.depth,
        });
      }
    }
    return items;
  }
  const parsed = parseQuery(query, projects);
  for (const project of searchProjects(projects, parsed)) {
    items.push({
      key: project.id,
      type: "project",
      group: "Treffer",
      project,
      depth: 0,
    });
  }
  const path = creatablePath(parsed, projects);
  if (path) {
    items.push({ key: "create", type: "create", group: "Neu", path });
  }
  return items;
}

/**
 * Projektauswahl: Suche, zuletzt benutzte Projekte, Baum und Anlegen.
 * „Eltern / Name“ legt ein Unterprojekt an; Tab übernimmt das markierte
 * Projekt als Eltern.
 */
export function ProjectPicker({
  id,
  value,
  onChange,
  "aria-describedby": describedBy,
  disabled,
}: {
  id?: string;
  value: string;
  onChange: (path: string) => void;
  "aria-describedby"?: string;
  disabled?: boolean;
}) {
  const { data: projects = [], isPending } = useProjects();
  const { data: areas = [] } = useAreas({ includeArchived: true });
  const create = useCreateProject();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const optionId = (key: string) => `${listId}-${key}`;
  const inputRef = useRef<HTMLInputElement>(null);

  const items = useMemo(
    () => buildItems(projects, query, value !== "", areas),
    [projects, query, value, areas],
  );
  const activeIndex = Math.min(active, Math.max(items.length - 1, 0));
  const activeItem = items[activeIndex];
  const current = projects.find((p) => p.path === value);
  const activeOptionId = activeItem ? optionId(activeItem.key) : undefined;

  // Der Fokus bleibt im Suchfeld: die markierte Option selbst ins Bild holen
  useEffect(() => {
    if (open && activeOptionId) {
      document
        .getElementById(activeOptionId)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [open, activeOptionId]);

  function close() {
    setOpen(false);
    setQuery("");
    setActive(0);
  }

  function choose(item: Item) {
    if (item.type === "none") {
      onChange("");
      close();
    } else if (item.type === "project") {
      onChange(item.project.path);
      close();
    } else {
      const parsed = parseQuery(query, projects);
      create.mutate(
        { name: parsed.leaf.trim(), parentId: parsed.parent?.id ?? null },
        {
          onSuccess: (project) => {
            onChange(project.path);
            toast.success(`Projekt „${project.name}“ angelegt`);
            close();
          },
          onError: (error) => toast.error(error.message),
        },
      );
    }
  }

  function descend(project: PickerProject) {
    setQuery(project.path + PROJECT_PATH_SEPARATOR);
    setActive(0);
    inputRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(
        (activeIndex + step + items.length) % Math.max(items.length, 1),
      );
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : items.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (activeItem) choose(activeItem);
    } else if (event.key === "Tab" && activeItem?.type === "project") {
      event.preventDefault();
      descend(activeItem.project);
    }
  }

  let lastGroup: string | null = null;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => (next ? setOpen(true) : close())}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-describedby={describedBy}
          disabled={disabled}
          className="h-11 w-full justify-between gap-2 px-3 font-normal sm:h-9"
        >
          {value ? (
            <span className="flex min-w-0 items-center gap-2">
              <ProjectDot color={current?.color ?? null} />
              <PathLabel path={value} />
              {current && <KindBadge kind={current.kind} />}
            </span>
          ) : (
            <span className="text-muted-foreground">Ohne Projekt</span>
          )}
          <ChevronsUpDown aria-hidden="true" className="size-4 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-(--radix-popover-trigger-width) min-w-80 p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <input
          ref={inputRef}
          role="combobox"
          aria-label="Projekt suchen oder anlegen"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Suchen oder „Eltern / Neu“ anlegen"
          className="h-10 w-full border-b bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground"
        />
        <div
          id={listId}
          role="listbox"
          aria-label="Projekte"
          className="max-h-80 overflow-y-auto p-1"
        >
          {isPending && (
            <p className="px-2 py-3 text-sm text-muted-foreground">Lädt …</p>
          )}
          {!isPending && items.length === 0 && (
            <p className="px-2 py-3 text-sm text-muted-foreground">
              {parseQuery(query, projects).unknownParent
                ? `Kein Projekt „${parseQuery(query, projects).unknownParent}“ – erst die Eltern anlegen.`
                : "Kein Projekt gefunden."}
            </p>
          )}
          {items.map((item, index) => {
            const heading =
              item.group && item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            const selected =
              item.type === "project"
                ? item.project.path === value
                : item.type === "none" && value === "";
            return (
              <div key={item.key}>
                {heading && (
                  <div
                    role="presentation"
                    className="px-2 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase"
                  >
                    {heading}
                  </div>
                )}
                <div
                  id={optionId(item.key)}
                  role="option"
                  aria-selected={selected}
                  tabIndex={-1}
                  onMouseMove={() => setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(item)}
                  onKeyDown={() => {}}
                  className={cn(
                    "group flex min-h-11 cursor-pointer items-center gap-2 rounded-sm px-2 text-sm sm:min-h-8",
                    index === activeIndex && "bg-accent text-accent-foreground",
                  )}
                >
                  {item.type === "none" && (
                    <span className="text-muted-foreground">Ohne Projekt</span>
                  )}
                  {item.type === "create" && (
                    <>
                      <Plus aria-hidden="true" className="size-4" />
                      <span className="truncate">
                        Neu anlegen: <PathLabel path={item.path} />
                      </span>
                      {create.isPending && (
                        <span className="ml-auto text-xs text-muted-foreground">
                          …
                        </span>
                      )}
                    </>
                  )}
                  {item.type === "project" && (
                    <>
                      <span
                        aria-hidden="true"
                        style={{ width: `${item.depth * 1}rem` }}
                        className="shrink-0"
                      />
                      <ProjectDot color={item.project.color} />
                      {item.group === "Alle Projekte" ? (
                        <span className="truncate">{item.project.name}</span>
                      ) : (
                        <PathLabel path={item.project.path} />
                      )}
                      <span className="ml-auto flex shrink-0 items-center gap-1">
                        {(item.project.work ||
                          (item.depth === 0 &&
                            item.project.kind === "work" &&
                            item.group === "Alle Projekte")) && (
                          <KindBadge kind="work" />
                        )}
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={`Unterprojekt in ${item.project.name} anlegen`}
                          title="Unterprojekt anlegen (Tab)"
                          onClick={(event) => {
                            event.stopPropagation();
                            descend(item.project);
                          }}
                          className="invisible rounded p-1 text-muted-foreground group-hover:visible hover:bg-background"
                        >
                          <CornerDownRight
                            aria-hidden="true"
                            className="size-3.5"
                          />
                        </button>
                        <Check
                          aria-hidden="true"
                          className={cn("size-4", !selected && "invisible")}
                        />
                      </span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <p className="border-t px-3 py-2 text-[12px] text-muted-foreground">
          ↑↓ wählen · Enter übernehmen · Tab: Unterprojekt anlegen
        </p>
      </PopoverContent>
    </Popover>
  );
}
