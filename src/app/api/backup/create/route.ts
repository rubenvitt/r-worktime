import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { dateKeyFromDbDate } from "@/lib/dates";
import { prisma } from "@/lib/prisma";

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { includeSettings = true } = body;

    // Get all user data
    const [
      user,
      userSettings,
      timeEntries,
      personalEntries,
      travelDays,
      absences,
      projects,
      lifeAreas,
      captureRules,
    ] = await Promise.all([
      prisma.user.findUnique({
        where: { id: session.user.id },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
        },
      }),
      includeSettings
        ? prisma.userSettings.findUnique({
            where: { userId: session.user.id },
          })
        : null,
      prisma.timeEntry.findMany({
        where: { userId: session.user.id },
        orderBy: { date: "asc" },
      }),
      prisma.personalEntry.findMany({
        where: { userId: session.user.id },
        orderBy: { startTime: "asc" },
      }),
      prisma.travelDay.findMany({
        where: { userId: session.user.id },
        orderBy: { date: "asc" },
        select: { date: true, isTravel: true },
      }),
      // Abwesenheiten (Timewarp und Dialog); Kalender-Integration und
      // Abgleichsprotokoll bleiben bewusst draußen (geheime Feed-URL)
      prisma.absence.findMany({
        where: { userId: session.user.id },
        orderBy: { startDate: "asc" },
      }),
      prisma.project.findMany({
        where: { userId: session.user.id },
        orderBy: { path: "asc" },
      }),
      prisma.lifeArea.findMany({
        where: { userId: session.user.id },
        orderBy: [{ sort: "asc" }, { name: "asc" }],
      }),
      prisma.captureRule.findMany({
        where: { userId: session.user.id },
        include: { project: { select: { path: true } } },
        orderBy: [{ kind: "asc" }, { key: "asc" }],
      }),
    ]);

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Calculate statistics for the backup
    const stats = {
      totalEntries: timeEntries.length,
      dateRange:
        timeEntries.length > 0
          ? {
              first: timeEntries[0].date,
              last: timeEntries[timeEntries.length - 1].date,
            }
          : null,
      entryTypes: timeEntries.reduce(
        (acc, entry) => {
          acc[entry.type] = (acc[entry.type] || 0) + 1;
          return acc;
        },
        {} as Record<string, number>,
      ),
      totalHours: timeEntries.reduce(
        (sum, entry) => sum + parseFloat(entry.duration.toString()),
        0,
      ),
      travelDays: travelDays.length,
      absences: absences.length,
    };

    // Create backup data structure
    const backup = {
      backupInfo: {
        version: "1.0",
        format: "r-worktime-backup",
        created: new Date().toISOString(),
        userId: user.id,
        statistics: stats,
      },
      userData: {
        profile: user,
        // Arbeits-Wurzeln stehen an den Projekten; so stellt der Restore sie richtig her
        settings: userSettings && {
          ...userSettings,
          workProjectRoots: projects.filter((p) => p.work).map((p) => p.path),
        },
        entries: timeEntries.map((entry) => ({
          id: entry.id,
          date: entry.date.toISOString(),
          startTime: entry.startTime.toISOString(),
          endTime: entry.endTime.toISOString(),
          duration: entry.duration.toString(),
          type: entry.type,
          description: entry.description,
          title: entry.title,
          notes: entry.notes,
          projectPath: entry.projectPath,
          externalId: entry.externalId,
          source: entry.source,
          billingStatus: entry.billingStatus,
          absenceId: entry.absenceId,
          createdAt: entry.createdAt.toISOString(),
          updatedAt: entry.updatedAt.toISOString(),
        })),
        // Private Zeit; ältere Backups haben dieses Feld nicht
        personalEntries: personalEntries.map((entry) => ({
          id: entry.id,
          date: dateKeyFromDbDate(entry.date),
          startTime: entry.startTime.toISOString(),
          endTime: entry.endTime.toISOString(),
          duration: entry.duration.toString(),
          title: entry.title,
          notes: entry.notes,
          projectPath: entry.projectPath,
          externalId: entry.externalId,
          source: entry.source,
        })),
        // Projektbaum; ältere Backups haben dieses Feld nicht
        projects: projects.map((project) => ({
          id: project.id,
          parentId: project.parentId,
          name: project.name,
          path: project.path,
          color: project.color,
          work: project.work,
          archivedAt: project.archivedAt?.toISOString() ?? null,
          timingPaths: project.timingPaths,
          areaId: project.areaId,
        })),
        // Lebensbereiche; ältere Backups haben dieses Feld nicht
        lifeAreas: lifeAreas.map((area) => ({
          id: area.id,
          name: area.name,
          color: area.color,
          sort: area.sort,
          zunderAreaId: area.zunderAreaId,
          archivedAt: area.archivedAt?.toISOString() ?? null,
        })),
        // Regeln für Vorschläge; ältere Backups haben dieses Feld nicht
        captureRules: captureRules.map((rule) => ({
          kind: rule.kind,
          key: rule.key,
          projectPath: rule.project.path,
        })),
        // Reisetag-Festlegungen; ältere Backups haben dieses Feld nicht
        travelDays: travelDays.map((day) => ({
          date: dateKeyFromDbDate(day.date),
          isTravel: day.isTravel,
        })),
        // Abwesenheiten; ältere Backups haben dieses Feld nicht
        absences: absences.map((absence) => ({
          id: absence.id,
          source: absence.source,
          externalUid: absence.externalUid,
          kind: absence.kind,
          rawType: absence.rawType,
          startDate: dateKeyFromDbDate(absence.startDate),
          endDate: dateKeyFromDbDate(absence.endDate),
          halfDay: absence.halfDay,
          status: absence.status,
          sequence: absence.sequence,
          lastSeenAt: absence.lastSeenAt?.toISOString() ?? null,
          suppressedDates: absence.suppressedDates,
        })),
      },
    };

    // Return the backup as JSON download
    const filename = `r-worktime-backup-${user.email.split("@")[0]}-${new Date().toISOString().split("T")[0]}.json`;

    return new NextResponse(JSON.stringify(backup, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-cache",
      },
    });
  } catch (error) {
    console.error("Error creating backup:", error);
    return NextResponse.json(
      { error: "Failed to create backup" },
      { status: 500 },
    );
  }
}

// GET endpoint for backup info/stats
export async function GET(_request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Get backup statistics
    const [entryCount, travelDayCount, oldestEntry, newestEntry] =
      await Promise.all([
        prisma.timeEntry.count({ where: { userId: session.user.id } }),
        prisma.travelDay.count({ where: { userId: session.user.id } }),
        prisma.timeEntry.findFirst({
          where: { userId: session.user.id },
          orderBy: { date: "asc" },
          select: { date: true },
        }),
        prisma.timeEntry.findFirst({
          where: { userId: session.user.id },
          orderBy: { date: "desc" },
          select: { date: true },
        }),
      ]);

    const hasSettings = await prisma.userSettings.findUnique({
      where: { userId: session.user.id },
    });

    return NextResponse.json({
      stats: {
        totalEntries: entryCount,
        totalTravelDays: travelDayCount,
        hasSettings: !!hasSettings,
        dateRange:
          oldestEntry && newestEntry
            ? {
                from: oldestEntry.date,
                to: newestEntry.date,
              }
            : null,
        estimatedSize: `${Math.ceil(entryCount / 100)} KB`, // Rough estimate
      },
      canBackup: true,
    });
  } catch (error) {
    console.error("Error getting backup info:", error);
    return NextResponse.json(
      { error: "Failed to get backup info" },
      { status: 500 },
    );
  }
}
