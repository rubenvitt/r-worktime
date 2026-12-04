import { berlinTodayKey } from "@/lib/dates";
import { rangeParams, withUser } from "@/lib/tracking/route";
import { activityBlocksOfDay } from "@/services/activity.service";
import { rangeSchema } from "@/services/tracking.service";

/** Aktivitätsblöcke eines Tages (from) ohne Eintrag, mit Vorschlag aus dem Verlauf. */
export const GET = withUser(async (userId, request) => {
  const { from } = rangeSchema.parse(rangeParams(request, berlinTodayKey()));
  return { data: await activityBlocksOfDay(userId, from) };
});
