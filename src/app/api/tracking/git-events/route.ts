import { berlinTodayKey } from "@/lib/dates";
import { rangeParams, readJson, withUser } from "@/lib/tracking/route";
import {
  gitEventBatchSchema,
  gitEventQuerySchema,
  ingestGitEvents,
  listGitEvents,
} from "@/services/git-event.service";

/** Git-Ereignisse eines Zeitraums, optional nach repo und ticket gefiltert. */
export const GET = withUser(async (userId, request) => {
  const params = new URL(request.url).searchParams;
  const query = gitEventQuerySchema.parse({
    ...rangeParams(request, berlinTodayKey()),
    repo: params.get("repo") ?? undefined,
    ticket: params.get("ticket") ?? undefined,
  });
  return { data: await listGitEvents(userId, query) };
});

/** Stapel vom lokalen Agenten; ein leerer Stapel meldet nur, dass der Collector läuft. */
export const POST = withUser(async (userId, request) => {
  const { events } = gitEventBatchSchema.parse(await readJson(request));
  return { data: await ingestGitEvents(userId, events) };
});
