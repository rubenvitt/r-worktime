import { readJson, withUser } from "@/lib/tracking/route";
import {
  deleteEntry,
  entryPatchSchema,
  updateEntry,
} from "@/services/tracking.service";

export const PATCH = withUser<{ id: string }>(
  async (userId, request, { id }) => {
    const patch = entryPatchSchema.parse(await readJson(request));
    return { data: await updateEntry(userId, id, patch) };
  },
);

export const DELETE = withUser<{ id: string }>(
  async (userId, _request, { id }) => {
    await deleteEntry(userId, id);
    return { data: { deleted: id } };
  },
);
