import { readJson, withSessionUser } from "@/lib/tracking/route";
import {
  getTravelSettings,
  travelSettingsSchema,
  updateTravelSettings,
} from "@/services/trip.service";

/** Projekte, unter denen Dienstreisen und private Fahrten gebucht werden. */
export const GET = withSessionUser(async (userId) => ({
  data: await getTravelSettings(userId),
}));

export const PUT = withSessionUser(async (userId, request) => {
  const input = travelSettingsSchema.parse(await readJson(request));
  return { data: await updateTravelSettings(userId, input) };
});
