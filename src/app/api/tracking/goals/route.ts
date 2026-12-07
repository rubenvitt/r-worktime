import { readJson, withUser } from "@/lib/tracking/route";
import { goalSyncSchema, syncZunderGoals } from "@/services/life-goal.service";

/** Zunder schickt die vollständige Liste seiner Ziele samt Zügen je Woche */
export const PUT = withUser(async (userId, request) => ({
  data: await syncZunderGoals(
    userId,
    goalSyncSchema.parse(await readJson(request)).goals,
  ),
}));
