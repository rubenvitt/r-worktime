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
import { areaHref, lifeWeekHref, pct } from "@/components/life/life-links";
import { useAreaStats } from "@/components/tracking/use-tracking";
import { Skeleton } from "@/components/ui/skeleton";
import {
  berlinTodayKey,
  isoWeekMonday,
  isoWeekOf,
  shiftDateKey,
} from "@/lib/dates";
import { NO_AREA } from "@/lib/tracking/life-stats";

export function AreaView({ areaId, day }: { areaId: string; day: string }) {
  const router = useRouter();
  const { year, week } = isoWeekOf(day);
  const monday = isoWeekMonday(year, week);
  const current = isoWeekOf(berlinTodayKey());
  const isCurrent = current.year === year && current.week === week;
  const { data, error, isLoading, refetch } = useAreaStats(areaId, monday);

  const title =
    areaId === NO_AREA ? "Ohne Bereich" : (data?.area?.name ?? "Lebensbereich");
  const go = (delta: number) =>
    router.push(areaHref(areaId, shiftDateKey(monday, delta * 7)));

  const weeks = data?.weeks ?? [];
  const thisWeek = weeks.at(-1)?.minutes ?? 0;
  const before = weeks.slice(-5, -1);
  const average = before.length
    ? Math.round(before.reduce((sum, w) => sum + w.minutes, 0) / 4)
    : 0;
  const recent = data?.projects.reduce((sum, p) => sum + p.minutes, 0) ?? 0;
  const max = Math.max(1, ...weeks.map((w) => w.minutes));

  return (
    <>
      <PageHeader
        title={title}
        description={
          <Link className="underline" href={lifeWeekHref({ year, week })}>
            Zurück zur Lebenszeit
          </Link>
        }
        meta={data?.area?.archived ? "In Zunder archiviert" : undefined}
        period={
          <PeriodNav
            label={`bis KW ${week}/${year}`}
            shortLabel={`KW ${week}`}
            onPrev={() => go(-1)}
            onNext={() => go(1)}
            onToday={() => router.push(areaHref(areaId, berlinTodayKey()))}
            isCurrent={isCurrent}
            prevLabel="Eine Woche zurück"
            nextLabel="Eine Woche vor"
            todayLabel="Diese Woche"
          />
        }
      />

      {error ? (
        <ErrorState
          title="Bereich konnte nicht geladen werden"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading || !data ? (
        <div className="space-y-6">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-60 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          <StatStrip>
            <Stat
              label={`KW ${week}`}
              value={<Duration minutes={thisWeek} />}
              emphasis
            />
            <Stat
              label="Schnitt"
              value={<Duration minutes={average} />}
              hint="4 Wochen davor"
            />
            <Stat
              label="12 Wochen"
              value={
                <Duration
                  minutes={weeks.reduce((sum, w) => sum + w.minutes, 0)}
                />
              }
            />
          </StatStrip>

          <Panel>
            <PanelHeader title="Verlauf" meta="Stunden je Woche" />
            <PanelBody>
              <ol className="flex h-40 items-end gap-1.5">
                {weeks.map((w) => {
                  const kw = isoWeekOf(w.from).week;
                  return (
                    <li
                      key={w.from}
                      className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                    >
                      <span className="sr-only">KW {kw}: </span>
                      <Duration
                        minutes={w.minutes}
                        className="hidden text-[11px] text-muted-foreground sm:inline"
                      />
                      <span className="sr-only sm:hidden">
                        <Duration minutes={w.minutes} />
                      </span>
                      <div
                        aria-hidden="true"
                        className={`w-full rounded-t-sm ${w.from === monday ? "bg-primary" : "bg-primary/40"}`}
                        style={{
                          height: pct(w.minutes, max),
                          minHeight: w.minutes > 0 ? 2 : 0,
                        }}
                      />
                      <span
                        aria-hidden="true"
                        className="num text-[11px] text-muted-foreground"
                      >
                        {kw}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </PanelBody>
          </Panel>

          <Panel>
            <PanelHeader title="Projekte" meta="Letzte 4 Wochen" />
            <PanelBody flush>
              {data.projects.length === 0 ? (
                <EmptyState
                  figure="hub"
                  title="Keine Zeit in den letzten 4 Wochen"
                />
              ) : (
                <ul className="divide-y">
                  {data.projects.map((p) => (
                    <li key={p.projectPath ?? ""} className="px-4 py-2.5">
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="truncate">
                          {p.projectPath ?? "Ohne Projekt"}
                        </span>
                        <Duration minutes={p.minutes} className="font-medium" />
                      </div>
                      <div
                        aria-hidden="true"
                        className="mt-1.5 h-2 rounded-full bg-muted"
                      >
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: pct(p.minutes, recent) }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </PanelBody>
          </Panel>
        </div>
      )}
    </>
  );
}
