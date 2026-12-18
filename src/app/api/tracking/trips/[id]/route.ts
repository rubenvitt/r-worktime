import { readJson, withUser } from "@/lib/tracking/route";
import { tripPatchSchema, updateTrip } from "@/services/trip.service";

/** Korrektur: Dienstreise/privat/ignorieren oder Verkehrsmittel; bucht neu. */
export const PATCH = withUser<{ id: string }>(
  async (userId, request, { id }) => {
    const patch = tripPatchSchema.parse(await readJson(request));
    return { data: await updateTrip(userId, id, patch) };
  },
);
