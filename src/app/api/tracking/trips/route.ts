import { berlinTodayKey } from "@/lib/dates";
import { rangeParams, readJson, withUser } from "@/lib/tracking/route";
import {
  ingestTrips,
  listTrips,
  tripBatchSchema,
  tripQuerySchema,
} from "@/services/trip.service";

/** Erkannte Fahrten eines Zeitraums (Berlin-Tage, beide inklusive). */
export const GET = withUser(async (userId, request) => {
  const { from, to } = tripQuerySchema.parse(
    rangeParams(request, berlinTodayKey()),
  );
  return { data: await listTrips(userId, from, to) };
});

/** Stapel vom Skoda-Abholer oder (später) vom iPhone; bucht neue Fahrten sofort. */
export const POST = withUser(async (userId, request) => {
  const { source, trips } = tripBatchSchema.parse(await readJson(request));
  return { data: await ingestTrips(userId, source, trips) };
});
