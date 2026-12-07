"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Duration } from "@/components/app/duration";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { PageHeader } from "@/components/app/page-header";
import { Panel, PanelBody, PanelHeader } from "@/components/app/panel";
import { PeriodNav } from "@/components/app/period-nav";
import { Stat, StatStrip } from "@/components/app/stat-strip";
import {
  areaHref,
  areaLabel,
  lifeWeekHref,
  pct,
  trackHref,
} from "@/components/life/life-links";
import { useLifeWeek } from "@/components/tracking/use-tracking";
import { Skeleton } from "@/components/ui/skeleton";
import {
  berlinTodayKey,
  isoWeekMonday,
  isoWeekOf,
  shiftDateKey,
  shiftIsoWeek,
} from "@/lib/dates";
import { formatDateShort, formatDuration } from "@/lib/format";
import { NO_AREA } from "@/lib/tracking/life-stats";

export function LifeWeekView({ year, week }: { year: number; week: number }) {
  const router = useRouter();
  const monday = isoWeekMonday(year, week);
  const sunday = shiftDateKey(monday, 6);
  const today = berlinTodayKey();
  const current = isoWeekOf(today);
  const isCurrent = current.year === year && current.week === week;
  const { data, error, isLoading, refetch } = useLifeWeek(monday);

  const go = (delta: number) =>
    router.push(lifeWeekHref(shiftIsoWeek(year, week, delta)));
  const dm = (key: string) => `${key.slice(8, 10)}.${key.slice(5, 7)}.`;

  const noArea = data?.areas.find((a) => a.key === NO_AREA)?.minutes ?? 0;
  const gaps = Object.entries(data?.unrecorded ?? {}).filter(([, m]) => m > 0);
  const unrecorded = gaps.reduce((sum, [, minutes]) => sum + minutes, 0);

  return (
    <>
      <PageHeader
        title="Lebenszeit"
        description="Wohin deine Zeit geht, nach Lebensbereich."
        period={
          <PeriodNav
            label={`KW ${week} · ${dm(monday)}–${dm(sunday)}${year}`}
            shortLabel={`KW ${week}`}
            onPrev={() => go(-1)}
            onNext={() => go(1)}
            onToday={() => router.push(lifeWeekHref(current))}
            isCurrent={isCurrent}
            prevLabel="Vorige Woche"
            nextLabel="Nächste Woche"
            todayLabel="Diese Woche"
          />
        }
      />

      {error ? (
        <ErrorState
          title="Lebenszeit konnte nicht geladen werden"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading || !data ? (
        <div className="space-y-6">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          <StatStrip>
            <Stat
              label="Erfasst"
              value={<Duration minutes={data.minutes} />}
              emphasis
            />
            <Stat
              label="Arbeit"
              value={<Duration minutes={data.workMinutes} />}
              hint="Zur Arbeitszeit"
              href={`/week/${year}/${week}`}
            />
            <Stat
              label="Privat"
              value={<Duration minutes={data.personalMinutes} />}
            />
            <Stat
              label="Ohne Bereich"
              value={<Duration minutes={noArea} />}
              tone={noArea > 0 ? "warning" : "neutral"}
              hint={noArea > 0 ? "Projekten einen Bereich geben" : undefined}
              href={noArea > 0 ? "/settings/tracking" : undefined}
            />
            <Stat
              label="Unerfasst"
              value={<Duration minutes={unrecorded} />}
              tone={unrecorded > 0 ? "warning" : "neutral"}
              hint={unrecorded > 0 ? "Aktivität ohne Eintrag" : undefined}
              // der jüngste Tag mit Lücke: dort fällt Nachtragen am leichtesten
              href={
                unrecorded > 0 ? trackHref(gaps[gaps.length - 1][0]) : undefined
              }
            />
          </StatStrip>

          {data.minutes === 0 && data.areas.length === 0 && unrecorded === 0 ? (
            <Panel>
              <EmptyState
                title="Keine Zeit in dieser Woche"
                description="Erfasste Arbeit und private Einträge erscheinen hier nach Lebensbereich."
                action={
                  <Link className="text-sm underline" href="/track">
                    Zeit erfassen
                  </Link>
                }
              />
            </Panel>
          ) : (
            <div className="grid gap-6 lg:grid-cols-2">
              <AreasPanel data={data} monday={monday} />
              <DaysPanel data={data} today={today} />
            </div>
          )}
        </div>
      )}
    </>
  );
}

type WeekData = NonNullable<ReturnType<typeof useLifeWeek>["data"]>;

function AreasPanel({ data, monday }: { data: WeekData; monday: string }) {
  const max = Math.max(1, ...data.areas.flatMap((a) => [a.minutes, a.average]));
  return (
    <Panel>
      <PanelHeader title="Bereiche" meta="Strich: Schnitt der 4 Wochen davor" />
      <PanelBody flush>
        <ul className="divide-y">
          {data.areas.map((area) => {
            const name = areaLabel(area.key, data.areaList);
            return (
              <li key={area.key}>
                <Link
                  href={areaHref(area.key, monday)}
                  className="block px-4 py-2.5 transition-colors duration-[120ms] hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate">{name}</span>
                    <span className="shrink-0">
                      <Duration
                        minutes={area.minutes}
                        className="font-medium"
                      />
                      <span className="ml-2 text-xs text-muted-foreground">
                        Ø <Duration minutes={area.average} />
                      </span>
                    </span>
                  </div>
                  <div
                    aria-hidden="true"
                    className="relative mt-1.5 h-2 rounded-full bg-muted"
                  >
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: pct(area.minutes, max) }}
                    />
                    {area.average > 0 ? (
                      <div
                        className="absolute -top-0.5 h-3 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
                        style={{ left: pct(area.average, max) }}
                      />
                    ) : null}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      </PanelBody>
    </Panel>
  );
}

function DaysPanel({ data, today }: { data: WeekData; today: string }) {
  const max = Math.max(1, ...data.days.map((d) => d.minutes));
  return (
    <Panel>
      <PanelHeader title="Tage" />
      <PanelBody flush>
        <ul className="divide-y">
          {data.days.map((day) => {
            const top = Object.entries(day.byArea).sort((a, b) => b[1] - a[1]);
            const shown = top.slice(0, 3);
            return (
              <li key={day.date} className="px-4 py-2.5">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span
                    className={day.date === today ? "font-medium" : undefined}
                  >
                    {formatDateShort(day.date)}
                    {day.date === today ? (
                      <span className="ml-2 text-xs text-muted-foreground">
                        heute
                      </span>
                    ) : null}
                  </span>
                  <Duration minutes={day.minutes} className="font-medium" />
                </div>
                <div
                  aria-hidden="true"
                  className="mt-1.5 h-2 rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: pct(day.minutes, max) }}
                  />
                </div>
                {data.unrecorded[day.date] > 0 ? (
                  <Link
                    href={trackHref(day.date)}
                    className="mt-1 inline-block text-xs text-warning underline underline-offset-2"
                  >
                    {formatDuration(data.unrecorded[day.date])} h Aktivität ohne
                    Eintrag
                  </Link>
                ) : null}
                {shown.length > 0 ? (
                  <p className="mt-1 truncate text-xs text-muted-foreground">
                    {shown
                      .map(
                        ([key, minutes]) =>
                          `${areaLabel(key, data.areaList)} ${formatDuration(minutes)}`,
                      )
                      .join(" · ")}
                    {top.length > shown.length
                      ? ` · +${top.length - shown.length}`
                      : ""}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      </PanelBody>
    </Panel>
  );
}
