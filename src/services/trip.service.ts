// Reise-Tracking (RWT-12): erkannte Fahrten annehmen und ohne Knopfdruck als Reisezeit
// buchen. Dienstreisen landen als Arbeit (time_entries), private Fahrten als private Zeit.
// Korrekturen (Dienstreise/privat/ignorieren, Verkehrsmittel) buchen den Eintrag neu.

import { EntrySource, type Prisma } from "@prisma/client";
import { z } from "zod";
import { berlinWallClock } from "@/lib/absence-range";
import { DAY_PROPERTY_TYPES } from "@/lib/absences/day-property";
import {
  berlinDateKey,
  berlinDayStart,
  berlinIsoString,
  shiftDateKey,
} from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { groupSameSkodaTrips, SKODA_SAME_START_MS } from "@/lib/skoda/trips";
import {
  classifyProjectPath,
  hoursBetween,
  joinDescription,
} from "@/lib/tracking/classify";
import { TrackingError } from "@/lib/tracking/errors";
import {
  classifyTrip,
  isCovered,
  MIN_TRIP_MINUTES,
  type Place,
  roundOutward,
  type TripFacts,
  type TripMode,
  type TripPurpose,
  tripMinutes,
  tripNotes,
} from "@/lib/travel/trip-rules";
import { overtimeService } from "@/services/overtime.service";
import { getWorkRoots } from "@/services/project.service";

export const MAX_TRIP_BATCH = 500;
/** Eine Fahrt darf höchstens so lang sein (wie ein Zeiteintrag). */
const MAX_TRIP_HOURS = 24;

export const DEFAULT_WORK_PATH = "Work ▸ INNOQ ▸ 🚂 Reisezeit";
export const DEFAULT_PERSONAL_PATH = "Personal";

const MODES = ["car", "train", "flight", "unclear"] as const;
const PURPOSES = ["work", "personal", "ignore"] as const;

const text = (max: number) =>
  z
    .string()
    .nullish()
    .transform((value) => value?.trim().slice(0, max) || null);

const latitude = z.number().min(-90).max(90).nullish();
const longitude = z.number().min(-180).max(180).nullish();

export const tripInputSchema = z
  .object({
    externalId: z.string().trim().min(1).max(200),
    vehicle: text(120),
    mode: z.enum(MODES).default("car"),
    startTime: z.iso.datetime({ offset: true }),
    endTime: z.iso.datetime({ offset: true }),
    distanceKm: z.number().min(0).max(100_000).nullish(),
    startName: text(300),
    endName: text(300),
    startLat: latitude,
    startLon: longitude,
    endLat: latitude,
    endLon: longitude,
  })
  .refine((trip) => new Date(trip.endTime) > new Date(trip.startTime), {
    message: "endTime muss nach startTime liegen",
    path: ["endTime"],
  })
  .refine(
    (trip) =>
      new Date(trip.endTime).getTime() - new Date(trip.startTime).getTime() <=
      MAX_TRIP_HOURS * 3_600_000,
    { message: `Eine Fahrt dauert höchstens ${MAX_TRIP_HOURS} Stunden` },
  );

export const tripBatchSchema = z.object({
  source: z.enum(["skoda", "phone"]),
  trips: z.array(tripInputSchema).max(MAX_TRIP_BATCH),
});

export const tripPatchSchema = z
  .object({
    purpose: z.enum(PURPOSES).optional(),
    mode: z.enum(MODES).optional(),
  })
  .refine((patch) => patch.purpose || patch.mode, {
    message: "purpose oder mode angeben",
  });

export const tripQuerySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
});

export const placeSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["home", "work"]),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  radiusM: z.number().int().min(50).max(50_000).default(500),
});

export const placesSchema = z.object({
  places: z.array(placeSchema).max(100),
});

export type TripInput = z.infer<typeof tripInputSchema>;
export type TripPatch = z.infer<typeof tripPatchSchema>;

type TripRow = Prisma.TripGetPayload<object>;
type Db = Prisma.TransactionClient | typeof prisma;

export interface TripView {
  id: string;
  source: string;
  vehicle: string | null;
  mode: TripMode;
  start: string;
  end: string;
  minutes: number;
  distanceKm: number | null;
  startName: string | null;
  endName: string | null;
  startPoint: { lat: number; lon: number } | null;
  endPoint: { lat: number; lon: number } | null;
  purpose: TripPurpose;
  purposeBy: "auto" | "manual";
  modeBy: "auto" | "manual";
  status: string;
  entryId: string | null;
  entryKind: string | null;
  /** Der gebuchte Eintrag (gerundet), sonst null */
  booking: { projectPath: string; start: string; end: string } | null;
}

function point(lat: number | null, lon: number | null) {
  return lat != null && lon != null ? { lat, lon } : null;
}

function toView(row: TripRow): TripView {
  return {
    id: row.id,
    source: row.source,
    vehicle: row.vehicle,
    mode: row.mode as TripMode,
    start: berlinIsoString(row.startTime),
    end: berlinIsoString(row.endTime),
    minutes: tripMinutes(row.startTime, row.endTime),
    distanceKm: row.distanceKm == null ? null : Number(row.distanceKm),
    startName: row.startName,
    endName: row.endName,
    startPoint: point(row.startLat, row.startLon),
    endPoint: point(row.endLat, row.endLon),
    purpose: row.purpose as TripPurpose,
    purposeBy: row.purposeBy as "auto" | "manual",
    modeBy: row.modeBy as "auto" | "manual",
    status: row.status,
    entryId: row.entryId,
    entryKind: row.entryKind,
    booking: null,
  };
}

/** Hängt den gebuchten Eintrag an (Projekt und gerundete Zeiten). */
async function withBookings(userId: string, rows: TripRow[]) {
  const ids = (kind: string) =>
    rows
      .filter((row) => row.entryKind === kind && row.entryId)
      .map((row) => row.entryId as string);
  const select = {
    id: true,
    projectPath: true,
    startTime: true,
    endTime: true,
  };
  const [work, personal] = await Promise.all([
    ids("work").length
      ? prisma.timeEntry.findMany({
          where: { userId, id: { in: ids("work") } },
          select,
        })
      : [],
    ids("personal").length
      ? prisma.personalEntry.findMany({
          where: { userId, id: { in: ids("personal") } },
          select,
        })
      : [],
  ]);
  const entries = new Map(
    [...work, ...personal].map((entry) => [entry.id, entry]),
  );
  return rows.map((row) => {
    const view = toView(row);
    const entry = row.entryId ? entries.get(row.entryId) : undefined;
    if (entry) {
      view.booking = {
        projectPath: entry.projectPath ?? "",
        start: berlinIsoString(entry.startTime),
        end: berlinIsoString(entry.endTime),
      };
    }
    return view;
  });
}

function factsOf(row: TripRow): TripFacts {
  return {
    mode: row.mode as TripMode,
    startTime: row.startTime,
    endTime: row.endTime,
    startName: row.startName,
    endName: row.endName,
    startLat: row.startLat,
    startLon: row.startLon,
    endLat: row.endLat,
    endLon: row.endLon,
  };
}

/** Hat sich an der Fahrt etwas geändert, das die Buchung betrifft? */
function sameFacts(row: TripRow, input: TripInput): boolean {
  return (
    row.startTime.getTime() === new Date(input.startTime).getTime() &&
    row.endTime.getTime() === new Date(input.endTime).getTime() &&
    row.mode === input.mode &&
    (row.startName ?? null) === (input.startName ?? null) &&
    (row.endName ?? null) === (input.endName ?? null) &&
    (row.startLat ?? null) === (input.startLat ?? null) &&
    (row.startLon ?? null) === (input.startLon ?? null) &&
    (row.endLat ?? null) === (input.endLat ?? null) &&
    (row.endLon ?? null) === (input.endLon ?? null) &&
    (row.distanceKm == null ? null : Number(row.distanceKm)) ===
      (input.distanceKm ?? null)
  );
}

async function loadPlaces(db: Db, userId: string): Promise<Place[]> {
  const rows = await db.travelPlace.findMany({ where: { userId } });
  return rows.map((row) => ({
    name: row.name,
    kind: row.kind as Place["kind"],
    latitude: row.latitude,
    longitude: row.longitude,
    radiusM: row.radiusM,
  }));
}

async function loadPaths(db: Db, userId: string) {
  const settings = await db.userSettings.findUnique({
    where: { userId },
    select: { travelWorkProjectPath: true, travelPersonalProjectPath: true },
  });
  return {
    work: settings?.travelWorkProjectPath || DEFAULT_WORK_PATH,
    personal: settings?.travelPersonalProjectPath || DEFAULT_PERSONAL_PATH,
  };
}

async function isTravelDay(db: Db, userId: string, start: Date) {
  const day = await db.travelDay.findUnique({
    where: {
      userId_date: { userId, date: berlinDayStart(berlinDateKey(start)) },
    },
    select: { isTravel: true },
  });
  return day?.isTravel === true;
}

/** Löscht den bisher gebuchten Eintrag der Fahrt (nur eigene, source TRAVEL). */
async function removeBooking(db: Db, userId: string, row: TripRow) {
  if (!row.entryId) return false;
  const where = { id: row.entryId, userId, source: EntrySource.TRAVEL };
  if (row.entryKind === "work") {
    const { count } = await db.timeEntry.deleteMany({ where });
    return count > 0;
  }
  await db.personalEntry.deleteMany({ where });
  return false;
}

/**
 * Arbeit und private Zeit, die das Fenster schneiden; ohne den eigenen Eintrag.
 * Abwesenheiten sind Eigenschaft des Tags (RWT-24) und decken keine Fahrt.
 */
async function entriesAround(
  db: Db,
  userId: string,
  window: { start: Date; end: Date },
) {
  const where = {
    userId,
    startTime: { lt: window.end },
    endTime: { gt: window.start },
  };
  const select = { startTime: true, endTime: true } as const;
  const [work, personal] = await Promise.all([
    db.timeEntry.findMany({
      where: { ...where, type: { notIn: [...DAY_PROPERTY_TYPES] } },
      select,
    }),
    db.personalEntry.findMany({ where, select }),
  ]);
  return [...work, ...personal].map((entry) => ({
    start: entry.startTime,
    end: entry.endTime,
  }));
}

interface Booking {
  status: string;
  entryId: string | null;
  entryKind: string | null;
  workChanged: boolean;
}

/**
 * Bucht die Fahrt nach ihrem Zweck. Nicht gebucht wird, was ignoriert ist, kürzer als
 * MIN_TRIP_MINUTES dauert oder schon zur Hälfte von anderen Einträgen gedeckt ist
 * (etwa eine von Hand nachgetragene Anreise).
 */
async function book(
  db: Db,
  userId: string,
  row: TripRow,
  purpose: TripPurpose,
  title: string,
): Promise<Booking> {
  const removedWork = await removeBooking(db, userId, row);
  const none = (status: string): Booking => ({
    status,
    entryId: null,
    entryKind: null,
    workChanged: removedWork,
  });

  if (purpose === "ignore") return none("ignored");
  if (tripMinutes(row.startTime, row.endTime) < MIN_TRIP_MINUTES) {
    return none("short");
  }

  const window = roundOutward(row.startTime, row.endTime);
  if (isCovered(window, await entriesAround(db, userId, window))) {
    return none("overlap");
  }

  const paths = await loadPaths(db, userId);
  const projectPath = purpose === "work" ? paths.work : paths.personal;
  const classification = classifyProjectPath(
    projectPath,
    await getWorkRoots(userId),
  );
  const notes = tripNotes({
    distanceKm: row.distanceKm == null ? null : Number(row.distanceKm),
    vehicle: row.vehicle,
    startName: row.startName,
    endName: row.endName,
  });
  const base = {
    userId,
    date: berlinDayStart(berlinDateKey(window.start)),
    startTime: window.start,
    endTime: window.end,
    duration: hoursBetween(window.start, window.end),
    title,
    notes,
    projectPath,
    externalId: `trip:${row.id}`,
    source: EntrySource.TRAVEL,
  };

  if (classification.kind === "personal") {
    const entry = await db.personalEntry.create({ data: base });
    return {
      status: "booked",
      entryId: entry.id,
      entryKind: "personal",
      workChanged: removedWork,
    };
  }
  const entry = await db.timeEntry.create({
    data: {
      ...base,
      type: classification.type,
      description: joinDescription(title, notes),
      billingStatus: "not_billable",
    },
  });
  return {
    status: "booked",
    entryId: entry.id,
    entryKind: "work",
    workChanged: true,
  };
}

async function classifyAndBook(
  db: Db,
  userId: string,
  row: TripRow,
  places: Place[],
): Promise<{ row: TripRow; workChanged: boolean }> {
  const auto = classifyTrip(
    factsOf(row),
    places,
    await isTravelDay(db, userId, row.startTime),
  );
  const purpose =
    row.purposeBy === "manual" ? (row.purpose as TripPurpose) : auto.purpose;
  const { workChanged, ...booking } = await book(
    db,
    userId,
    row,
    purpose,
    auto.title,
  );
  const updated = await db.trip.update({
    where: { id: row.id },
    data: { purpose, ...booking },
  });
  return { row: updated, workChanged };
}

async function findSameSkodaTrip(db: Db, userId: string, input: TripInput) {
  const start = new Date(input.startTime).getTime();
  return db.trip.findFirst({
    where: {
      userId,
      source: "skoda",
      vehicle: input.vehicle ?? null,
      startTime: {
        gte: new Date(start - SKODA_SAME_START_MS),
        lte: new Date(start + SKODA_SAME_START_MS),
      },
    },
    orderBy: { endTime: "desc" },
  });
}

/**
 * Räumt doppelte Skoda-Fahrten auf (siehe SKODA_SAME_START_MS in lib/skoda/trips): Es bleibt die Fassung
 * mit dem spätesten Ende, Korrekturen von Hand gehen auf sie über, die übrigen
 * verschwinden samt ihrem Eintrag, und die verbleibende Fahrt wird neu gebucht.
 */
export async function mergeSkodaDuplicates(userId: string): Promise<number> {
  const rows = await prisma.trip.findMany({
    where: { userId, source: "skoda" },
  });
  const groups = groupSameSkodaTrips(rows).filter((group) => group.length > 1);
  if (groups.length === 0) return 0;

  const places = await loadPlaces(prisma, userId);
  let removed = 0;
  let workChanged = false;
  for (const group of groups) {
    const byEnd = [...group].sort(
      (a, b) =>
        b.endTime.getTime() - a.endTime.getTime() ||
        b.updatedAt.getTime() - a.updatedAt.getTime(),
    );
    const keep = byEnd[0];
    const others = byEnd.slice(1);
    const latest = (rows: TripRow[]) =>
      [...rows].sort(
        (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
      )[0];
    const manualPurpose = latest(group.filter((r) => r.purposeBy === "manual"));
    const manualMode = latest(group.filter((r) => r.modeBy === "manual"));

    const outcome = await prisma.$transaction(async (tx) => {
      let changed = false;
      for (const row of others) {
        changed = (await removeBooking(tx, userId, row)) || changed;
      }
      await tx.trip.deleteMany({
        where: { userId, id: { in: others.map((row) => row.id) } },
      });
      const row = await tx.trip.update({
        where: { id: keep.id },
        data: {
          ...(manualPurpose && {
            purpose: manualPurpose.purpose,
            purposeBy: "manual",
          }),
          ...(manualMode && { mode: manualMode.mode, modeBy: "manual" }),
        },
      });
      const booked = await classifyAndBook(tx, userId, row, places);
      return { workChanged: changed || booked.workChanged };
    });
    removed += others.length;
    workChanged ||= outcome.workChanged;
  }
  if (workChanged) overtimeService.invalidateCache(userId);
  return removed;
}

export interface IngestResult {
  received: number;
  created: number;
  updated: number;
  unchanged: number;
  booked: number;
}

/**
 * Nimmt einen Stapel Fahrten an. Neue und geänderte Fahrten werden (neu) gebucht,
 * unveränderte bleiben, wie sie sind. Korrekturen von Hand (purposeBy bzw. modeBy
 * manual) überleben jeden neuen Abruf.
 */
export async function ingestTrips(
  userId: string,
  source: "skoda" | "phone",
  trips: TripInput[],
): Promise<IngestResult> {
  const result: IngestResult = {
    received: trips.length,
    created: 0,
    updated: 0,
    unchanged: 0,
    booked: 0,
  };
  if (trips.length === 0) return result;

  const places = await loadPlaces(prisma, userId);
  let workChanged = false;

  for (let input of trips) {
    const data = {
      vehicle: input.vehicle ?? null,
      mode: input.mode,
      startTime: new Date(input.startTime),
      endTime: new Date(input.endTime),
      distanceKm: input.distanceKm ?? null,
      startName: input.startName ?? null,
      endName: input.endName ?? null,
      startLat: input.startLat ?? null,
      startLon: input.startLon ?? null,
      endLat: input.endLat ?? null,
      endLon: input.endLon ?? null,
    };
    const existing =
      (await prisma.trip.findUnique({
        where: {
          userId_source_externalId: {
            userId,
            source,
            externalId: input.externalId,
          },
        },
      })) ??
      (source === "skoda"
        ? await findSameSkodaTrip(prisma, userId, input)
        : null);
    // Von Hand gewähltes Verkehrsmittel bleibt
    if (existing?.modeBy === "manual") {
      input = { ...input, mode: existing.mode as TripMode };
      data.mode = input.mode;
    }
    if (
      existing &&
      existing.externalId === input.externalId &&
      sameFacts(existing, input)
    ) {
      result.unchanged++;
      continue;
    }

    const outcome = await prisma.$transaction(async (tx) => {
      const row = existing
        ? await tx.trip.update({
            where: { id: existing.id },
            data: { ...data, externalId: input.externalId },
          })
        : await tx.trip.create({
            data: {
              ...data,
              userId,
              source,
              externalId: input.externalId,
              purpose: "personal",
              status: "new",
            },
          });
      return classifyAndBook(tx, userId, row, places);
    });

    if (existing) result.updated++;
    else result.created++;
    if (outcome.row.status === "booked") result.booked++;
    workChanged ||= outcome.workChanged;
  }

  if (workChanged) overtimeService.invalidateCache(userId);
  return result;
}

export async function listTrips(
  userId: string,
  from: string,
  to: string,
): Promise<TripView[]> {
  if (to < from) throw new TrackingError("to liegt vor from", 400);
  const rows = await prisma.trip.findMany({
    where: {
      userId,
      startTime: {
        gte: berlinWallClock(from, 0),
        lt: berlinWallClock(shiftDateKey(to, 1), 0),
      },
    },
    orderBy: { startTime: "asc" },
  });
  return withBookings(userId, rows);
}

/** Korrektur von Hand: Zweck oder Verkehrsmittel ändern, Eintrag neu buchen. */
export async function updateTrip(
  userId: string,
  id: string,
  patch: TripPatch,
): Promise<TripView> {
  const existing = await prisma.trip.findFirst({ where: { id, userId } });
  if (!existing) throw new TrackingError("Fahrt nicht gefunden", 404);

  const places = await loadPlaces(prisma, userId);
  const outcome = await prisma.$transaction(async (tx) => {
    const row = await tx.trip.update({
      where: { id },
      data: {
        ...(patch.mode && { mode: patch.mode, modeBy: "manual" }),
        ...(patch.purpose && { purpose: patch.purpose, purposeBy: "manual" }),
      },
    });
    return classifyAndBook(tx, userId, row, places);
  });
  if (outcome.workChanged) overtimeService.invalidateCache(userId);
  const [view] = await withBookings(userId, [outcome.row]);
  return view;
}

/** Löscht Fahrten samt ihrem gebuchten Eintrag (etwa überholte Handy-Abschnitte). */
export async function deleteTrips(userId: string, ids: string[]) {
  if (ids.length === 0) return 0;
  let workChanged = false;
  await prisma.$transaction(async (tx) => {
    const rows = await tx.trip.findMany({ where: { userId, id: { in: ids } } });
    for (const row of rows) {
      workChanged = (await removeBooking(tx, userId, row)) || workChanged;
    }
    await tx.trip.deleteMany({ where: { userId, id: { in: ids } } });
  });
  if (workChanged) overtimeService.invalidateCache(userId);
  return ids.length;
}

export async function listPlaces(userId: string) {
  const rows = await prisma.travelPlace.findMany({
    where: { userId },
    orderBy: { name: "asc" },
  });
  return rows.map(({ id, name, kind, latitude, longitude, radiusM }) => ({
    id,
    name,
    kind,
    latitude,
    longitude,
    radiusM,
  }));
}

/** Ersetzt alle bekannten Orte. Gebuchte Fahrten bleiben, wie sie sind. */
export async function replacePlaces(
  userId: string,
  places: z.infer<typeof placeSchema>[],
) {
  await prisma.$transaction([
    prisma.travelPlace.deleteMany({ where: { userId } }),
    prisma.travelPlace.createMany({
      data: places.map((place) => ({ ...place, userId })),
    }),
  ]);
  return listPlaces(userId);
}

export const travelSettingsSchema = z.object({
  workProjectPath: z.string().trim().min(1).max(500),
  personalProjectPath: z.string().trim().min(1).max(500),
});

export async function getTravelSettings(userId: string) {
  const paths = await loadPaths(prisma, userId);
  return {
    workProjectPath: paths.work,
    personalProjectPath: paths.personal,
  };
}

/** Gilt für künftige Buchungen; gebuchte Fahrten behalten ihr Projekt. */
export async function updateTravelSettings(
  userId: string,
  input: z.infer<typeof travelSettingsSchema>,
) {
  const data = {
    travelWorkProjectPath: input.workProjectPath,
    travelPersonalProjectPath: input.personalProjectPath,
  };
  await prisma.userSettings.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });
  return getTravelSettings(userId);
}
