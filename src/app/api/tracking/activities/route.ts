import { berlinTodayKey } from "@/lib/dates";
import { rangeParams, readJson, withUser } from "@/lib/tracking/route";
import {
  activityBatchSchema,
  activityQuerySchema,
  ingestActivities,
  listActivities,
} from "@/services/activity.service";

/** Aktivitäten eines Zeitraums; search=a|b filtert App, Titel und Pfad. */
export const GET = withUser(async (userId, request) => {
  const params = new URL(request.url).searchParams;
  const query = activityQuerySchema.parse({
    ...rangeParams(request, berlinTodayKey()),
    search: params.get("search") ?? undefined,
    device: params.get("device") ?? undefined,
  });
  return { data: await listActivities(userId, query) };
});

/** Stapel vom lokalen Agenten; doppelt gesendete werden übersprungen. */
export const POST = withUser(async (userId, request) => {
  const { activities } = activityBatchSchema.parse(await readJson(request));
  return { data: await ingestActivities(userId, activities), status: 201 };
});
