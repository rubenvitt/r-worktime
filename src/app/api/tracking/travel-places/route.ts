import { readJson, withUser } from "@/lib/tracking/route";
import {
  listPlaces,
  placesSchema,
  replacePlaces,
} from "@/services/trip.service";

/** Bekannte Orte fürs Reise-Tracking (Zuhause, Arbeitsorte). */
export const GET = withUser(async (userId) => ({
  data: await listPlaces(userId),
}));

/** Ersetzt alle Orte. */
export const PUT = withUser(async (userId, request) => {
  const { places } = placesSchema.parse(await readJson(request));
  return { data: await replacePlaces(userId, places) };
});
