"use client";

import Link from "next/link";
import { useState } from "react";
import { Duration } from "@/components/app/duration";
import { Panel, PanelBody, PanelHeader } from "@/components/app/panel";
import { areaHref, areaLabel, pct } from "@/components/life/life-links";
import {
  useLifeInsights,
  useLifeReview,
} from "@/components/tracking/use-tracking";
import { Skeleton } from "@/components/ui/skeleton";
import { isoWeekOf } from "@/lib/dates";
import { formatDuration } from "@/lib/format";
import {
  type Fragmentation,
  NO_AREA,
  SHORT_BLOCK,
  type WeekByArea,
} from "@/lib/tracking/life-stats";
import type { LifeAreaInfo } from "@/services/life-area.service";

/** Bereiche, die im Verlauf eine eigene Farbe bekommen; der Rest ist „Weitere“ */
const STACKED_AREAS = 5;
const OTHERS = "others";
const SHOWN_WEEKS = { short: 13, long: 52 } as const;

/** Unter den Wochenkarten: Kam zu kurz, Verlauf, Arbeit und Leben, Muster */
export function LifeInsights({
  monday,
  areas,
}: {
  monday: string;
  areas: LifeAreaInfo[];
}) {
  const { data, error, isLoading } = useLifeInsights(monday);
  return (
    <>
      {error ? (
        <Panel>
          <PanelBody>
            <p className="text-sm text-muted-foreground">
              Verlauf und Muster konnten nicht geladen werden.
            </p>
          </PanelBody>
        </Panel>
      ) : isLoading || !data ? (
        <Skeleton className="h-60 w-full" />
      ) : (
        <>
          {data.neglected.length > 0 ? (
            <NeglectedPanel
              neglected={data.neglected}
              areas={areas}
              monday={monday}
            />
          ) : null}
          <TrendPanel weeks={data.weeks} areas={areas} monday={monday} />
          <div className="grid gap-6 lg:grid-cols-2">
            <BalancePanel weeks={data.weeks.slice(-SHOWN_WEEKS.short)} />
            <PatternsPanel
              heatmap={data.patterns.heatmap}
              week={data.patterns.week}
              range={data.patterns.range}
            />
          </div>
        </>
      )}
    </>
  );
}

/** KI-Rückblick; lädt nach der Woche und fehlt ohne KI */
export function ReviewPanel({ monday }: { monday: string }) {
  const { data, error, isLoading } = useLifeReview(monday);
  if (!isLoading && !error && !data) return null;
  return (
    <Panel>
      <PanelHeader
        title="Rückblick"
        meta={
          data
            ? `KI · ${new Date(data.generatedAt).toLocaleString("de-DE", {
                dateStyle: "short",
                timeStyle: "short",
              })}`
            : "KI"
        }
      />
      <PanelBody>
        {isLoading ? (
          <div
            role="status"
            className="space-y-2"
            aria-label="Rückblick wird geschrieben"
          >
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        ) : error ? (
          <p className="text-sm text-muted-foreground">
            Rückblick nicht verfügbar: {error.message}
          </p>
        ) : (
          <p className="text-sm leading-relaxed">{data?.text}</p>
        )}
      </PanelBody>
    </Panel>
  );
}

function NeglectedPanel({
  neglected,
  areas,
  monday,
}: {
  neglected: Array<{ key: string; daysSince: number; usualWeekly: number }>;
  areas: LifeAreaInfo[];
  monday: string;
}) {
  return (
    <Panel>
      <PanelHeader
        title="Kam zu kurz"
        meta="Bereiche ohne Zeit seit 2 Wochen"
      />
      <PanelBody flush>
        <ul className="divide-y">
          {neglected.map((item) => (
            <li key={item.key}>
              <Link
                href={areaHref(item.key, monday)}
                className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm transition-colors duration-[120ms] hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="truncate">{areaLabel(item.key, areas)}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  seit {sinceText(item.daysSince)} keine Zeit
                  {item.usualWeekly > 0 ? (
                    <>
                      {" "}
                      · sonst <Duration minutes={item.usualWeekly} /> je Woche
                    </>
                  ) : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </PanelBody>
    </Panel>
  );
}

function sinceText(days: number) {
  const weeks = Math.floor(days / 7);
  return weeks >= 2 ? `${weeks} Wochen` : `${days} Tagen`;
}

function TrendPanel({
  weeks: allWeeks,
  areas,
  monday,
}: {
  weeks: WeekByArea[];
  areas: LifeAreaInfo[];
  monday: string;
}) {
  const [range, setRange] = useState<keyof typeof SHOWN_WEEKS>("short");
  const weeks = allWeeks.slice(-SHOWN_WEEKS[range]);

  // Die größten Bereiche des Zeitraums bekommen eine Farbe, der Rest wird zusammengefasst
  const totals = new Map<string, number>();
  for (const week of weeks) {
    for (const [key, minutes] of Object.entries(week.byArea)) {
      totals.set(key, (totals.get(key) ?? 0) + minutes);
    }
  }
  const top = [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, STACKED_AREAS)
    .map(([key]) => key);
  const series = [...top, ...(totals.size > top.length ? [OTHERS] : [])];
  const color = (key: string, i: number) =>
    key === OTHERS
      ? "var(--muted-foreground)"
      : (areas.find((a) => a.id === key)?.color ?? `var(--chart-${i + 1})`);
  const segments = (week: WeekByArea) =>
    series.map((key) =>
      key === OTHERS
        ? Object.entries(week.byArea)
            .filter(([k]) => !top.includes(k))
            .reduce((sum, [, m]) => sum + m, 0)
        : (week.byArea[key] ?? 0),
    );
  const max = Math.max(1, ...weeks.map((w) => w.minutes));
  // Schnitt über die Wochen davor ab der ersten erfassten Zeit, ohne die gewählte
  const first = weeks.findIndex((w) => w.minutes > 0);
  const history = first < 0 ? [] : weeks.slice(first, -1);
  const average = (i: number) =>
    history.length
      ? history.reduce((sum, w) => sum + (segments(w)[i] ?? 0), 0) /
        history.length
      : 0;
  const label = (key: string) =>
    key === OTHERS ? "Weitere" : areaLabel(key, areas);

  return (
    <Panel>
      <PanelHeader
        title="Verlauf"
        meta="Stunden je Woche · Ø der Wochen davor · ▲▼ deutlich über/unter üblich"
        actions={
          <fieldset className="flex gap-1 text-xs">
            <legend className="sr-only">Zeitraum</legend>
            {(["short", "long"] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={range === key}
                onClick={() => setRange(key)}
                className={`rounded-md px-2 py-1 transition-colors duration-[120ms] ${range === key ? "bg-accent font-medium" : "text-muted-foreground hover:bg-accent"}`}
              >
                {key === "short" ? "Quartal" : "Jahr"}
              </button>
            ))}
          </fieldset>
        }
      />
      <PanelBody>
        <ol
          className={`flex h-44 items-end ${range === "long" ? "gap-px" : "gap-1.5"}`}
        >
          {weeks.map((week) => {
            const kw = isoWeekOf(week.from).week;
            const parts = segments(week);
            return (
              <li
                key={week.from}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                title={`KW ${kw}: ${formatDuration(week.minutes)} h`}
              >
                <span className="sr-only">
                  KW {kw}: <Duration minutes={week.minutes} />
                  {week.outlier === "high"
                    ? ", deutlich mehr als üblich"
                    : week.outlier === "low"
                      ? ", deutlich weniger als üblich"
                      : ""}
                </span>
                <span
                  aria-hidden="true"
                  className={`text-[10px] leading-none ${week.outlier === "high" ? "text-warning" : "text-muted-foreground"}`}
                >
                  {week.outlier === "high"
                    ? "▲"
                    : week.outlier === "low"
                      ? "▼"
                      : " "}
                </span>
                <div
                  aria-hidden="true"
                  className={`flex w-full flex-col-reverse overflow-hidden rounded-t-sm ${week.from === monday ? "" : "opacity-60"}`}
                  style={{ height: pct(week.minutes, max) }}
                >
                  {parts.map((minutes, i) =>
                    minutes > 0 ? (
                      <div
                        key={series[i]}
                        style={{
                          height: pct(minutes, week.minutes),
                          background: color(series[i], i),
                        }}
                      />
                    ) : null,
                  )}
                </div>
                <span
                  aria-hidden="true"
                  className={`num text-[10px] text-muted-foreground ${range === "long" && kw % 4 !== 1 ? "invisible" : ""}`}
                >
                  {kw}
                </span>
              </li>
            );
          })}
        </ol>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {series.map((key, i) => (
            <li key={key} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-2.5 rounded-sm"
                style={{ background: color(key, i) }}
              />
              {key === OTHERS || key === NO_AREA ? (
                label(key)
              ) : (
                <Link
                  className="underline-offset-2 hover:underline"
                  href={areaHref(key, monday)}
                >
                  {label(key)}
                </Link>
              )}
              <span className="text-muted-foreground">
                Ø <Duration minutes={average(i)} />
              </span>
            </li>
          ))}
        </ul>
      </PanelBody>
    </Panel>
  );
}

function BalancePanel({ weeks }: { weeks: WeekByArea[] }) {
  const current = weeks[weeks.length - 1];
  const before = weeks.slice(0, -1).filter((w) => w.minutes > 0);
  const avg = (pick: (w: WeekByArea) => number) =>
    before.length ? before.reduce((s, w) => s + pick(w), 0) / before.length : 0;
  const share = (w: WeekByArea) =>
    w.minutes > 0 ? (w.workMinutes / w.minutes) * 100 : 0;
  const max = Math.max(1, ...weeks.map((w) => w.workEvening + w.workWeekend));

  const rows = [
    {
      label: "Anteil Arbeit",
      value: `${Math.round(share(current))} %`,
      usual: `${Math.round(avg(share))} %`,
    },
    {
      label: "Arbeit abends",
      value: <Duration minutes={current.workEvening} />,
      usual: <Duration minutes={avg((w) => w.workEvening)} />,
    },
    {
      label: "Arbeit am Wochenende",
      value: <Duration minutes={current.workWeekend} />,
      usual: <Duration minutes={avg((w) => w.workWeekend)} />,
    },
  ];

  return (
    <Panel>
      <PanelHeader
        title="Arbeit und Leben"
        meta="Abends: Mo–Fr vor 6 und ab 18 Uhr"
      />
      <PanelBody>
        <dl className="grid grid-cols-3 gap-3">
          {rows.map((row) => (
            <div key={row.label}>
              <dt className="text-xs text-muted-foreground">{row.label}</dt>
              <dd className="mt-0.5 text-lg font-medium">{row.value}</dd>
              <dd className="text-xs text-muted-foreground">Ø {row.usual}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-muted-foreground">
          Arbeit abends und am Wochenende, {weeks.length} Wochen
        </p>
        <ol aria-hidden="true" className="mt-1.5 flex h-16 items-end gap-1">
          {weeks.map((w) => (
            <li
              key={w.from}
              className="flex h-full min-w-0 flex-1 flex-col-reverse"
              title={`KW ${isoWeekOf(w.from).week}: abends ${formatDuration(w.workEvening)} h, Wochenende ${formatDuration(w.workWeekend)} h`}
            >
              <div
                className="w-full bg-primary/70"
                style={{ height: pct(w.workEvening, max) }}
              />
              <div
                className="w-full rounded-t-sm bg-warning/70"
                style={{ height: pct(w.workWeekend, max) }}
              />
            </li>
          ))}
        </ol>
        <ul className="mt-2 flex gap-4 text-xs text-muted-foreground">
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-primary/70" /> abends
          </li>
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-warning/70" /> Wochenende
          </li>
        </ul>
      </PanelBody>
    </Panel>
  );
}

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

function PatternsPanel({
  heatmap,
  week,
  range,
}: {
  heatmap: number[][];
  week: Fragmentation;
  range: Fragmentation;
}) {
  const max = Math.max(1, ...heatmap.flat());
  const shortShare = (f: Fragmentation) =>
    f.blocks > 0 ? Math.round((f.shortBlocks / f.blocks) * 100) : 0;
  return (
    <Panel>
      <PanelHeader
        title="Muster"
        meta="Wann erfasste Zeit anfällt, 13 Wochen"
      />
      <PanelBody>
        <div
          role="img"
          aria-label="Erfasste Zeit nach Wochentag und Stunde der letzten 13 Wochen"
          className="grid grid-cols-[auto_repeat(24,minmax(0,1fr))] gap-px text-[10px] text-muted-foreground"
        >
          <span />
          {Array.from({ length: 24 }, (_, hour) => (
            <span key={hour} className="text-center">
              {hour % 6 === 0 ? hour : ""}
            </span>
          ))}
          {heatmap.map((row, day) => (
            <Row
              key={WEEKDAYS[day]}
              label={WEEKDAYS[day]}
              row={row}
              max={max}
            />
          ))}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <dt className="text-xs text-muted-foreground">
              Blöcke unter {SHORT_BLOCK} min
            </dt>
            <dd className="mt-0.5 text-lg font-medium">
              {week.shortBlocks} von {week.blocks}
            </dd>
            <dd className="text-xs text-muted-foreground">
              {shortShare(week)} % · 13 Wochen {shortShare(range)} %
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Typischer Block</dt>
            <dd className="mt-0.5 text-lg font-medium">
              <Duration minutes={week.medianMinutes} />
            </dd>
            <dd className="text-xs text-muted-foreground">
              13 Wochen <Duration minutes={range.medianMinutes} />
            </dd>
          </div>
        </dl>
      </PanelBody>
    </Panel>
  );
}

function Row({
  label,
  row,
  max,
}: {
  label: string;
  row: number[];
  max: number;
}) {
  return (
    <>
      <span className="pr-1.5 leading-4">{label}</span>
      {row.map((minutes, hour) => (
        <span
          key={hour}
          className="h-4 rounded-[2px] bg-primary"
          style={{
            opacity: minutes > 0 ? 0.12 + (minutes / max) * 0.88 : 0.04,
          }}
          title={`${label} ${hour}–${hour + 1} Uhr: ${formatDuration(minutes)} h`}
        />
      ))}
    </>
  );
}
