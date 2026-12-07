import { readJson, withUser } from "@/lib/tracking/route";
import {
  captureRuleSchema,
  listRules,
  saveRule,
} from "@/services/capture-rule.service";

export const GET = withUser(async (userId) => ({
  data: await listRules(userId),
}));

export const POST = withUser(async (userId, request) => ({
  data: await saveRule(
    userId,
    captureRuleSchema.parse(await readJson(request)),
  ),
}));
