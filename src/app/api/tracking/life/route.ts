import { berlinTodayKey } from "@/lib/dates";
import { withUser } from "@/lib/tracking/route";
import { getLifeWeek } from "@/services/life.service";

/** Woche nach Lebensbereich; `?date=` ein Tag der Woche, sonst heute */
export const GET = withUser(async (userId, request) => ({
  data: await getLifeWeek(
    userId,
    new URL(request.url).searchParams.get("date") ?? berlinTodayKey(),
  ),
}));
