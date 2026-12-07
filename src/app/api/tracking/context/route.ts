import { readJson, withUser } from "@/lib/tracking/route";
import {
  agentContextSchema,
  getAgentContext,
  setAgentContext,
} from "@/services/agent-context.service";

export const GET = withUser(async (userId) => ({
  data: await getAgentContext(userId),
}));

export const PUT = withUser(async (userId, request) => {
  const { content } = agentContextSchema.parse(await readJson(request));
  return { data: await setAgentContext(userId, content) };
});
