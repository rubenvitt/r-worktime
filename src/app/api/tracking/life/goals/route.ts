import { berlinTodayKey } from "@/lib/dates";
import { withUser } from "@/lib/tracking/route";
import { getLifeGoals } from "@/services/life.service";

/** Zunder-Ziele der Woche mit Zügen und Ist-Zeit; `?date=` ein Tag der Woche */
export const GET = withUser(async (userId, request) => ({
  data: await getLifeGoals(
    userId,
    new URL(request.url).searchParams.get("date") ?? berlinTodayKey(),
  ),
}));
