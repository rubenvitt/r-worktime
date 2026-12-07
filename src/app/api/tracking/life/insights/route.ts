import { berlinTodayKey } from "@/lib/dates";
import { withUser } from "@/lib/tracking/route";
import { getLifeInsights } from "@/services/life.service";

/** Verlauf, vernachlässigte Bereiche und Muster bis zur Woche von `?date=` */
export const GET = withUser(async (userId, request) => ({
  data: await getLifeInsights(
    userId,
    new URL(request.url).searchParams.get("date") ?? berlinTodayKey(),
  ),
}));
