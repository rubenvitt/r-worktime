import { z } from "zod";
import { berlinTodayKey } from "@/lib/dates";
import { withUser } from "@/lib/tracking/route";
import { hoursOfDay } from "@/services/activity.service";

export const GET = withUser(async (userId, request) => {
  const day = z.iso
    .date()
    .parse(new URL(request.url).searchParams.get("date") ?? berlinTodayKey());
  return { data: { date: day, hours: await hoursOfDay(userId, day) } };
});
