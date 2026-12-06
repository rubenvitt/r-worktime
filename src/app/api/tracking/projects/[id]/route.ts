import { z } from "zod";
import { readJson, withUser } from "@/lib/tracking/route";
import { updateProject } from "@/services/project.service";

const patchSchema = z.object({
  name: z.string().max(200).optional(),
  parentId: z.string().nullable().optional(),
  color: z.string().max(20).nullable().optional(),
  archived: z.boolean().optional(),
  work: z.boolean().optional(),
  areaId: z.string().nullable().optional(),
  /** Wechseln dadurch Einträge zwischen Arbeit und privat, erst mit true */
  confirm: z.boolean().optional(),
});

export const PATCH = withUser<{ id: string }>(
  async (userId, request, { id }) => {
    const { confirm, ...patch } = patchSchema.parse(await readJson(request));
    // status "needs_confirmation": Vorschau, mit confirm: true erneut senden
    return { data: await updateProject(userId, id, patch, { confirm }) };
  },
);
