import { z } from "zod";
import { readJson, withSessionUser } from "@/lib/tracking/route";
import { aiSuggestionsEnabled } from "@/services/entry-suggestion.service";
import { getWorkRoots, setWorkRoots } from "@/services/tracking.service";

const settingsSchema = z.object({
  workProjectRoots: z.array(z.string().max(500)).max(50),
});

export const GET = withSessionUser(async (userId) => ({
  data: {
    workProjectRoots: await getWorkRoots(userId),
    aiSuggestions: aiSuggestionsEnabled(),
  },
}));

export const PUT = withSessionUser(async (userId, request) => {
  const { workProjectRoots } = settingsSchema.parse(await readJson(request));
  return {
    data: { workProjectRoots: await setWorkRoots(userId, workProjectRoots) },
  };
});
