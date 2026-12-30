"use client";

import {
  ChevronRight,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { PageContainer } from "@/components/app/page-container";
import { PageHeader } from "@/components/app/page-header";
import { Panel, PanelBody, PanelHeader } from "@/components/app/panel";
import { StatusBadge } from "@/components/app/status-badge";
import { ProjectPicker } from "@/components/tracking/project-picker";
import {
  useActivityBlocks,
  useCreateEntry,
  useDayEntries,
  useDeleteEntry,
  useSaveCaptureRule,
  useStartTimer,
  useStopTimer,
  useSuggestEntry,
  useTimer,
  useWorkRoots,
} from "@/components/tracking/use-tracking";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { berlinWallClock } from "@/lib/absence-range";
import { dayShareLabel } from "@/lib/absences/day-property";
import { berlinTodayKey, shiftDateKey } from "@/lib/dates";
import { clock, formatDuration, formatTimeRange } from "@/lib/format";

function ProjectField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Projekt</Label>
      <ProjectPicker
        id={id}
        value={value}
        onChange={onChange}
        aria-describedby={`${id}-hint`}
      />
      <p id={`${id}-hint`} className="text-[13px] text-muted-foreground">
        Projekte unter einem Arbeitsprojekt zählen als Arbeitszeit, alles andere
        ist privat. Verwalten unter{" "}
        <Link href="/settings/tracking" className="underline">
          Einstellungen → Erfassung
        </Link>
        .
      </p>
    </div>
  );
}

/** Minuten seit start, jede Minute neu berechnet. */
function useElapsedMinutes(start: string | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!start) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [start]);
  return start
    ? Math.max(0, Math.floor((now - new Date(start).getTime()) / 60_000))
    : 0;
}

function TimerPanel() {
  const { data: timer, isLoading } = useTimer();
  const start = useStartTimer();
  const stop = useStopTimer();
  const [title, setTitle] = useState("");
  const [projectPath, setProjectPath] = useState("");
  const elapsed = useElapsedMinutes(timer?.start);

  const handleStart = (event: FormEvent) => {
    event.preventDefault();
    start.mutate(
      { title, projectPath },
      {
        onSuccess: ({ warning }) => {
          if (warning) toast.warning(warning);
          setTitle("");
          setProjectPath("");
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

  const handleStop = () =>
    stop.mutate(undefined, {
      onSuccess: ({ entry }) => {
        toast.success(
          entry
            ? `Gespeichert: ${formatDuration(entry.minutes)} h`
            : "Gestoppt, unter einer Minute wird nichts gespeichert",
        );
        if (entry?.warning) toast.warning(entry.warning);
      },
      onError: (error) => toast.error(error.message),
    });

  // Ausweg für einen vergessenen Timer, der sich nicht mehr speichern lässt
  const handleDiscard = () => {
    if (!window.confirm("Timer verwerfen? Die Zeit wird nicht gespeichert.")) {
      return;
    }
    stop.mutate(
      { discard: true },
      {
        onSuccess: () => toast.success("Timer verworfen"),
        onError: (error) => toast.error(error.message),
      },
    );
  };

  return (
    <Panel aria-labelledby="timer-title">
      <PanelHeader
        title={<span id="timer-title">Timer</span>}
        actions={
          timer ? (
            <StatusBadge tone="neutral">
              läuft seit {formatDuration(elapsed)} h
            </StatusBadge>
          ) : null
        }
      />
      <PanelBody className="space-y-4">
        {isLoading ? null : timer ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 sm:flex-1">
              <p className="truncate text-sm font-medium">
                {timer.title || "Ohne Titel"}
              </p>
              <p className="truncate text-[13px] text-muted-foreground">
                {timer.projectPath || "Ohne Projekt"}
              </p>
            </div>
            <Button
              type="button"
              className="h-11 sm:h-9"
              onClick={handleStop}
              disabled={stop.isPending}
            >
              {stop.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Square aria-hidden="true" />
              )}
              Stoppen
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11 sm:h-9"
              onClick={handleDiscard}
              disabled={stop.isPending}
            >
              <Trash2 aria-hidden="true" />
              Verwerfen
            </Button>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={handleStart}>
            <div className="space-y-2">
              <Label htmlFor="timer-entry-title">Was machst du?</Label>
              <Input
                id="timer-entry-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <ProjectField
              id="timer-project"
              value={projectPath}
              onChange={setProjectPath}
            />
            <Button
              type="submit"
              className="h-11 sm:h-9"
              disabled={start.isPending}
            >
              {start.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Play aria-hidden="true" />
              )}
              Timer starten
            </Button>
          </form>
        )}
      </PanelBody>
    </Panel>
  );
}

function toInstant(day: string, time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return berlinWallClock(day, hour, minute).toISOString();
}

/** Von–Bis an einem Tag; ein Ende vor dem Beginn liegt am Folgetag (z. B. 23:00–00:30). */
function toRange(day: string, from: string, to: string) {
  return {
    start: toInstant(day, from),
    end: toInstant(to < from ? shiftDateKey(day, 1) : day, to),
  };
}

interface EntryDraft {
  /** Genaue Zeiten eines Blocks, gelten bis Von oder Bis geändert werden */
  exact?: { start: string; end: string };
  from: string;
  to: string;
  title: string;
  notes: string;
  projectPath: string;
}

const EMPTY_DRAFT: EntryDraft = {
  from: "",
  to: "",
  title: "",
  notes: "",
  projectPath: "",
};

/**
 * Felder für einen neuen Eintrag. Mit onSaved (Aktivitätsblock) endet es nach dem
 * Speichern, ohne (Nachtragen) bleibt es offen für den nächsten Eintrag.
 */
const NO_RULE = "none";

function EntryFields({
  day,
  draft,
  ruleKeys = [],
  onSaved,
  onCancel,
}: {
  day: string;
  draft: EntryDraft;
  /** Apps und Hosts des Aktivitätsblocks, die sich als Regel merken lassen */
  ruleKeys?: Array<{ kind: "app" | "host"; key: string }>;
  onSaved?: () => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const create = useCreateEntry();
  const saveRule = useSaveCaptureRule();
  const [rule, setRule] = useState(NO_RULE);
  const suggest = useSuggestEntry();
  const { data: settings } = useWorkRoots();
  const [from, setFrom] = useState(draft.from);
  const [to, setTo] = useState(draft.to);
  const [title, setTitle] = useState(draft.title);
  const [notes, setNotes] = useState(draft.notes);
  const [projectPath, setProjectPath] = useState(draft.projectPath);
  const [exact, setExact] = useState(draft.exact);
  // genaue Blockzeiten überstehen auch die Zeitumstellung, HH:MM allein nicht
  const range = () => exact ?? toRange(day, from, to);

  const handleSuggest = () =>
    suggest.mutate(range(), {
      onSuccess: (suggestion) => {
        setTitle(suggestion.title);
        setProjectPath(suggestion.projectPath);
        setNotes(suggestion.notes);
      },
      onError: (error) => toast.error(error.message),
    });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      { ...range(), title, notes, projectPath },
      {
        onSuccess: (entry) => {
          toast.success(
            `${entry.kind === "work" ? "Arbeitszeit" : "Private Zeit"} gespeichert`,
          );
          if (entry.warning) toast.warning(entry.warning);
          const chosen = ruleKeys.find((k) => `${k.kind}:${k.key}` === rule);
          if (chosen && entry.projectPath) {
            // Promise statt mutate-Callbacks: onSaved schließt das Formular gleich danach
            saveRule
              .mutateAsync({ ...chosen, projectPath: entry.projectPath })
              .then(() =>
                toast.success(`Gemerkt: ${chosen.key} → ${entry.projectPath}`),
              )
              .catch((error: Error) =>
                toast.error(`Regel nicht gemerkt: ${error.message}`),
              );
          }
          if (onSaved) return onSaved();
          setExact(undefined);
          setFrom(to);
          setTo("");
          setTitle("");
          setNotes("");
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          <Label htmlFor={`${id}-from`}>Von</Label>
          <Input
            id={`${id}-from`}
            type="time"
            required
            value={from}
            onChange={(event) => {
              setExact(undefined);
              setFrom(event.target.value);
            }}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-to`}>Bis</Label>
          <Input
            id={`${id}-to`}
            type="time"
            required
            value={to}
            onChange={(event) => {
              setExact(undefined);
              setTo(event.target.value);
            }}
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-title`}>Titel</Label>
        <Input
          id={`${id}-title`}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <ProjectField
        id={`${id}-project`}
        value={projectPath}
        onChange={setProjectPath}
      />
      {ruleKeys.length > 0 ? (
        <div className="space-y-2">
          <Label htmlFor={`${id}-rule`}>Für künftige Vorschläge merken</Label>
          <Select value={rule} onValueChange={setRule}>
            <SelectTrigger id={`${id}-rule`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_RULE}>Nicht merken</SelectItem>
              {ruleKeys.map((k) => (
                <SelectItem
                  key={`${k.kind}:${k.key}`}
                  value={`${k.kind}:${k.key}`}
                >
                  {k.kind === "host" ? "Website" : "App"}: {k.key} → dieses
                  Projekt
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <div className="space-y-2">
        <Label htmlFor={`${id}-notes`}>Notiz</Label>
        <Input
          id={`${id}-notes`}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          className="h-11 sm:h-9"
          disabled={create.isPending}
        >
          {create.isPending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <Plus aria-hidden="true" />
          )}
          Eintrag speichern
        </Button>
        {settings?.aiSuggestions ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 sm:h-9"
            onClick={handleSuggest}
            disabled={!from || !to || suggest.isPending}
          >
            {suggest.isPending ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles aria-hidden="true" />
            )}
            KI-Vorschlag
          </Button>
        ) : null}
        {onCancel ? (
          <Button
            type="button"
            variant="ghost"
            className="h-11 sm:h-9"
            onClick={onCancel}
          >
            Schließen
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function ActivityBlocks({ day }: { day: string }) {
  const { data: blocks } = useActivityBlocks(day);
  const [open, setOpen] = useState<string | null>(null);
  if (!blocks?.length) return null;

  return (
    <Panel aria-labelledby="activity-blocks-title">
      <PanelHeader
        title={<span id="activity-blocks-title">Aktivität ohne Eintrag</span>}
        meta={`${formatDuration(blocks.reduce((sum, block) => sum + block.minutes, 0))} h`}
      />
      <ul className="divide-y">
        {blocks.map((block) => {
          const isOpen = open === block.start;
          return (
            <li key={block.start}>
              <button
                type="button"
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : block.start)}
              >
                <ChevronRight
                  className={`size-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-90" : ""}`}
                  aria-hidden="true"
                />
                <div className="w-24 shrink-0 text-[13px] tabular-nums text-muted-foreground">
                  {formatTimeRange(block.start, block.end)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">
                    {[...block.apps, ...block.labels].join(" · ")}
                  </p>
                  {block.journal.length ? (
                    <p className="truncate text-[13px] text-muted-foreground">
                      Claude:{" "}
                      {block.journal.map((item) => item.title).join(" · ")}
                    </p>
                  ) : null}
                  {block.suggestion ? (
                    <p className="truncate text-[13px] text-muted-foreground">
                      Vorschlag: {block.suggestion.title || "Ohne Titel"} ·{" "}
                      {block.suggestion.projectPath || "Ohne Projekt"}
                      {block.suggestion.area
                        ? ` · ${block.suggestion.area}`
                        : ""}
                      {block.suggestion.rule
                        ? ` · Regel: ${block.suggestion.rule}`
                        : ""}
                    </p>
                  ) : null}
                </div>
                <div className="text-sm tabular-nums">
                  {formatDuration(block.minutes)}
                </div>
              </button>
              {isOpen ? (
                <div className="space-y-3 px-4 pb-4">
                  {block.journal.length ? (
                    <ul
                      className="space-y-2 rounded-md bg-muted/50 px-3 py-2 text-[13px]"
                      aria-label="Claude-Sessions laut Journal"
                    >
                      {block.journal.map((item) => (
                        <li key={item.start + item.title}>
                          <p>
                            <span className="tabular-nums text-muted-foreground">
                              {formatTimeRange(item.start, item.end)}
                            </span>{" "}
                            {item.title}
                            {item.project ? (
                              <span className="text-muted-foreground">
                                {" "}
                                · {item.project}
                              </span>
                            ) : null}
                          </p>
                          {item.summary ? (
                            <p className="line-clamp-2 text-muted-foreground">
                              {item.summary.split("\n").join(" · ")}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <EntryFields
                    day={day}
                    draft={{
                      exact: { start: block.start, end: block.end },
                      from: clock(new Date(block.start)),
                      to: clock(new Date(block.end)),
                      title: block.suggestion?.title ?? "",
                      notes: block.suggestion?.notes ?? "",
                      projectPath: block.suggestion?.projectPath ?? "",
                    }}
                    ruleKeys={[
                      ...block.hosts.map((key) => ({
                        kind: "host" as const,
                        key,
                      })),
                      ...block.apps.map((key) => ({
                        kind: "app" as const,
                        key,
                      })),
                    ]}
                    onSaved={() => setOpen(null)}
                    onCancel={() => setOpen(null)}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function EntryForm({ day }: { day: string }) {
  return (
    <Panel aria-labelledby="entry-form-title">
      <PanelHeader title={<span id="entry-form-title">Nachtragen</span>} />
      <PanelBody>
        <EntryFields day={day} draft={EMPTY_DRAFT} />
      </PanelBody>
    </Panel>
  );
}

function DayEntries({ day }: { day: string }) {
  const { data: entries, isLoading, error, refetch } = useDayEntries(day);
  const remove = useDeleteEntry();
  const total = entries?.reduce((sum, entry) => sum + entry.minutes, 0) ?? 0;

  return (
    <Panel aria-labelledby="day-entries-title">
      <PanelHeader
        title={<span id="day-entries-title">Einträge des Tages</span>}
        meta={entries?.length ? `${formatDuration(total)} h` : undefined}
      />
      {error ? (
        <ErrorState
          title="Einträge konnten nicht geladen werden"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading ? null : !entries?.length ? (
        <EmptyState figure="drawer" title="Noch nichts erfasst" />
      ) : (
        <ul className="divide-y">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center gap-3 px-4 py-3">
              <div className="w-24 shrink-0 text-[13px] tabular-nums text-muted-foreground">
                {entry.allDay
                  ? dayShareLabel(entry.dayShare ?? 1)
                  : formatTimeRange(entry.start, entry.end)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">
                  {entry.title || "Ohne Titel"}
                </p>
                <p className="truncate text-[13px] text-muted-foreground">
                  {entry.projectPath || "Ohne Projekt"} ·{" "}
                  {entry.kind === "work" ? "Arbeit" : "Privat"}
                </p>
              </div>
              <div className="text-sm tabular-nums">
                {entry.allDay ? null : formatDuration(entry.minutes)}
              </div>
              {entry.source === "MANUAL" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 sm:size-9"
                  aria-label={`Eintrag ${entry.title ?? ""} löschen`}
                  disabled={remove.isPending}
                  onClick={() =>
                    remove.mutate(entry.id, {
                      onError: (deleteError) =>
                        toast.error(deleteError.message),
                    })
                  }
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              ) : (
                // Platzhalter, damit die Spalten bündig bleiben
                <span className="size-11 sm:size-9" aria-hidden="true" />
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function TrackView({ initialDay }: { initialDay?: string }) {
  const [day, setDay] = useState(() => initialDay ?? berlinTodayKey());

  return (
    <PageContainer width="form">
      <PageHeader
        title="Erfassen"
        description="Timer starten oder Zeit nachtragen, für Arbeit und Privates."
      />
      <div className="space-y-6">
        <TimerPanel />
        <div className="flex items-end gap-3">
          <div className="space-y-2">
            <Label htmlFor="track-day">Tag</Label>
            <Input
              id="track-day"
              type="date"
              value={day}
              onChange={(event) =>
                setDay(event.target.value || berlinTodayKey())
              }
            />
          </div>
        </div>
        <ActivityBlocks day={day} />
        <EntryForm day={day} />
        <DayEntries day={day} />
      </div>
    </PageContainer>
  );
}
