// Skoda-Verbindung des Reise-Trackings: anmelden, Fahrten abholen, als Reisezeit buchen.
// Das Passwort geht nur einmal an Skoda; gespeichert wird der Refresh-Token, verschlüsselt.

import type { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  decryptSecret,
  encryptSecret,
  isEncryptionConfigured,
} from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import {
  type FetchLike,
  SkodaAuthError,
  SkodaClient,
  type SkodaVehicle,
} from "@/lib/skoda/client";
import { dedupeByStart, mapSkodaTrips } from "@/lib/skoda/trips";
import { TrackingError } from "@/lib/tracking/errors";
import {
  type IngestResult,
  ingestTrips,
  mergeSkodaDuplicates,
} from "@/services/trip.service";

/** So viele Tage holt jeder Abruf; bekannte Fahrten bleiben unverändert. */
export const SKODA_SYNC_DAYS = 7;
/** Abstand der automatischen Abrufe. */
export const SKODA_SYNC_INTERVAL_MINUTES = 30;

export const skodaConnectSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(200),
});

export interface PublicSkodaStatus {
  encryptionConfigured: boolean;
  connected: boolean;
  needsLogin: boolean;
  email: string | null;
  vehicles: SkodaVehicle[];
  syncEnabled: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  lastSyncStats: IngestResult | null;
  running: boolean;
}

const globalForSkoda = globalThis as unknown as {
  __skodaSyncLocks?: Set<string>;
};
const running: Set<string> =
  globalForSkoda.__skodaSyncLocks ?? new Set<string>();
globalForSkoda.__skodaSyncLocks = running;

export function isSkodaSyncRunning(userId: string): boolean {
  return running.has(userId);
}

function clientFor(fetchImpl?: FetchLike) {
  return new SkodaClient(fetchImpl);
}

function requireEncryption() {
  if (!isEncryptionConfigured()) {
    throw new TrackingError(
      "Auf dem Server fehlt TIMING_TOKEN_ENCRYPTION_KEY; ohne ihn lässt sich die Skoda-Anmeldung nicht speichern.",
      503,
    );
  }
}

/** Fehlertext ohne Tokens oder Antwortkörper. */
export function sanitizeSkodaError(error: unknown): string {
  if (error instanceof SkodaAuthError) return error.message;
  if (error instanceof Error && error.name === "SkodaApiError") {
    return error.message;
  }
  if (error instanceof Error && error.name === "TimeoutError") {
    return "Skoda antwortet nicht (Zeitüberschreitung)";
  }
  return "Abruf fehlgeschlagen";
}

export async function getSkodaStatus(
  userId: string,
): Promise<PublicSkodaStatus> {
  const row = await prisma.skodaIntegration.findUnique({ where: { userId } });
  return {
    encryptionConfigured: isEncryptionConfigured(),
    connected: Boolean(row),
    needsLogin: Boolean(row) && !row?.refreshTokenEnc,
    email: row?.email ?? null,
    vehicles: (row?.vehicles as SkodaVehicle[] | null) ?? [],
    syncEnabled: row?.syncEnabled ?? false,
    lastSyncAt: row?.lastSyncAt?.toISOString() ?? null,
    lastSyncStatus: row?.lastSyncStatus ?? null,
    lastSyncError: row?.lastSyncError ?? null,
    lastSyncStats: (row?.lastSyncStats as IngestResult | null) ?? null,
    running: running.has(userId),
  };
}

/** Anmelden, Fahrzeuge lesen, Refresh-Token speichern und gleich einmal abholen. */
export async function connectSkoda(
  userId: string,
  email: string,
  password: string,
  fetchImpl?: FetchLike,
): Promise<PublicSkodaStatus> {
  requireEncryption();
  const client = clientFor(fetchImpl);
  let tokens: Awaited<ReturnType<SkodaClient["login"]>>;
  let vehicles: SkodaVehicle[];
  try {
    tokens = await client.login(email, password);
    vehicles = await client.vehicles(tokens.accessToken);
  } catch (error) {
    throw new TrackingError(sanitizeSkodaError(error), 400);
  }
  const data = {
    email,
    refreshTokenEnc: encryptSecret(tokens.refreshToken),
    vehicles: vehicles as unknown as Prisma.InputJsonValue,
    syncEnabled: true,
    lastSyncError: null,
    lastSyncStatus: null,
  };
  await prisma.skodaIntegration.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });
  await syncSkodaForUser(userId, fetchImpl).catch(() => undefined);
  return getSkodaStatus(userId);
}

export async function disconnectSkoda(userId: string): Promise<void> {
  await prisma.skodaIntegration.deleteMany({ where: { userId } });
}

export async function setSkodaSyncEnabled(
  userId: string,
  syncEnabled: boolean,
): Promise<PublicSkodaStatus> {
  const { count } = await prisma.skodaIntegration.updateMany({
    where: { userId },
    data: { syncEnabled },
  });
  if (count === 0) throw new TrackingError("Skoda ist nicht verbunden", 404);
  return getSkodaStatus(userId);
}

/**
 * Holt die Fahrten der letzten SKODA_SYNC_DAYS Tage aller Fahrzeuge und bucht sie.
 * Ist der Refresh-Token abgelaufen, wird er gelöscht: dann einmal neu verbinden.
 */
export async function syncSkodaForUser(
  userId: string,
  fetchImpl?: FetchLike,
  now = new Date(),
): Promise<IngestResult> {
  if (running.has(userId)) {
    throw new TrackingError("Ein Abruf läuft schon", 409);
  }
  const row = await prisma.skodaIntegration.findUnique({ where: { userId } });
  if (!row) throw new TrackingError("Skoda ist nicht verbunden", 404);
  if (!row.refreshTokenEnc) {
    throw new TrackingError("Bitte Skoda neu verbinden", 409);
  }

  running.add(userId);
  try {
    const client = clientFor(fetchImpl);
    let tokens: Awaited<ReturnType<SkodaClient["refresh"]>>;
    try {
      tokens = await client.refresh(decryptSecret(row.refreshTokenEnc));
    } catch (error) {
      const expired = error instanceof SkodaAuthError;
      await prisma.skodaIntegration.update({
        where: { userId },
        data: {
          ...(expired && { refreshTokenEnc: null }),
          lastSyncAt: now,
          lastSyncStatus: "error",
          lastSyncError: sanitizeSkodaError(error),
        },
      });
      throw error;
    }
    // Der alte Refresh-Token ist verbraucht: den neuen sofort sichern
    await prisma.skodaIntegration.update({
      where: { userId },
      data: { refreshTokenEnc: encryptSecret(tokens.refreshToken) },
    });

    try {
      const vehicles = await client.vehicles(tokens.accessToken);
      const from = new Date(now.getTime() - SKODA_SYNC_DAYS * 86_400_000);
      const trips = [];
      for (const vehicle of vehicles) {
        const raw = await client.singleTrips(
          tokens.accessToken,
          vehicle.vin,
          from,
          now,
        );
        trips.push(...mapSkodaTrips(raw, vehicle.name));
      }
      // Alte Dubletten (Skoda wechselt die Trip-ID bei jedem Abruf) zuerst aufräumen
      await mergeSkodaDuplicates(userId);
      const result = await ingestTrips(userId, "skoda", dedupeByStart(trips));
      await prisma.skodaIntegration.update({
        where: { userId },
        data: {
          vehicles: vehicles as unknown as Prisma.InputJsonValue,
          lastSyncAt: now,
          lastSyncStatus: "success",
          lastSyncError: null,
          lastSyncStats: result as unknown as Prisma.InputJsonValue,
        },
      });
      return result;
    } catch (error) {
      await prisma.skodaIntegration.update({
        where: { userId },
        data: {
          lastSyncAt: now,
          lastSyncStatus: "error",
          lastSyncError: sanitizeSkodaError(error),
        },
      });
      throw error;
    }
  } finally {
    running.delete(userId);
  }
}

export function isSkodaSyncDue(
  row: { syncEnabled: boolean; lastSyncAt: Date | null },
  now: Date,
): boolean {
  if (!row.syncEnabled) return false;
  if (!row.lastSyncAt) return true;
  return (
    now.getTime() - row.lastSyncAt.getTime() >=
    SKODA_SYNC_INTERVAL_MINUTES * 60_000
  );
}

/** Für den Scheduler: alle fälligen Verbindungen nacheinander. */
export async function runSkodaSyncs(now = new Date()): Promise<void> {
  if (!isEncryptionConfigured()) return;
  const rows = await prisma.skodaIntegration.findMany({
    where: { syncEnabled: true, refreshTokenEnc: { not: null } },
    select: { userId: true, syncEnabled: true, lastSyncAt: true },
  });
  for (const row of rows) {
    if (!isSkodaSyncDue(row, now) || running.has(row.userId)) continue;
    try {
      const result = await syncSkodaForUser(row.userId, undefined, now);
      console.info(
        `[skoda-sync] User ${row.userId}: ${result.received} Fahrten, ${result.created} neu, ${result.booked} gebucht`,
      );
    } catch (error) {
      console.warn(
        `[skoda-sync] User ${row.userId}: ${sanitizeSkodaError(error)}`,
      );
    }
  }
}
