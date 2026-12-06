import { z } from "zod";
import { readJson, withUser } from "@/lib/tracking/route";
import { listAreas, syncZunderAreas } from "@/services/life-area.service";

const syncSchema = z.object({
  areas: z
    .array(
      z.object({
        zunderAreaId: z.string().min(1).max(100),
        name: z.string().trim().min(1).max(200),
        sort: z.number().int(),
        archived: z.boolean(),
      }),
    )
    .max(500),
});

export const GET = withUser(async (userId, request) => ({
  data: await listAreas(userId, {
    includeArchived: new URL(request.url).searchParams.get("archived") === "1",
  }),
}));

/** Zunder schickt die vollständige Liste seiner Bereiche */
export const PUT = withUser(async (userId, request) => ({
  data: await syncZunderAreas(
    userId,
    syncSchema.parse(await readJson(request)).areas,
  ),
}));
