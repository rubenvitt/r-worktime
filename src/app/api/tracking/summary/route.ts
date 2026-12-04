import { berlinTodayKey } from "@/lib/dates";
import { rangeParams, withUser } from "@/lib/tracking/route";
import { rangeSchema, summarize } from "@/services/tracking.service";

export const GET = withUser(async (userId, request) => {
  const { from, to } = rangeSchema.parse(
    rangeParams(request, berlinTodayKey()),
  );
  return { data: { from, to, ...(await summarize(userId, from, to)) } };
});
