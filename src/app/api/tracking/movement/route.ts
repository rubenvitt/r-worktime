import { berlinTodayKey } from "@/lib/dates";
import { rangeParams, readJson, withUser } from "@/lib/tracking/route";
import {
  ingestMovement,
  listMovement,
  movementBatchSchema,
  movementQuerySchema,
} from "@/services/movement.service";

/** Punkte und Bewegungsarten eines Zeitraums (Berlin-Tage, beide inklusive). */
export const GET = withUser(async (userId, request) => {
  const { from, to } = movementQuerySchema.parse(
    rangeParams(request, berlinTodayKey()),
  );
  return { data: await listMovement(userId, from, to) };
});

/** Paket der iPhone-App; doppelte Zeitstempel werden übersprungen. */
export const POST = withUser(async (userId, request) => ({
  data: await ingestMovement(
    userId,
    movementBatchSchema.parse(await readJson(request)),
  ),
}));
