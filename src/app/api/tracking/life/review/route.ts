import { berlinTodayKey } from "@/lib/dates";
import { withUser } from "@/lib/tracking/route";
import { getLifeReview } from "@/services/life-review.service";

/** KI-Rückblick der Woche von `?date=`; null ohne KI oder ohne erfasste Zeit */
export const GET = withUser(async (userId, request) => ({
  data: await getLifeReview(
    userId,
    new URL(request.url).searchParams.get("date") ?? berlinTodayKey(),
  ),
}));
