import { berlinTodayKey } from "@/lib/dates";
import { withUser } from "@/lib/tracking/route";
import { getAreaStats } from "@/services/life.service";

/** Verlauf eines Bereichs; `id` "none" = Zeit ohne Bereich */
export const GET = withUser<{ id: string }>(
  async (userId, request, { id }) => ({
    data: await getAreaStats(
      userId,
      id,
      new URL(request.url).searchParams.get("date") ?? berlinTodayKey(),
    ),
  }),
);
