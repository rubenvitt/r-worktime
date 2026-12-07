import { readJson, withUser } from "@/lib/tracking/route";
import {
  phoenixSyncSchema,
  syncZunderPhoenix,
} from "@/services/life-phoenix.service";

/** Zunder schickt Feuer-Schritte und Flammen aller Wochen */
export const PUT = withUser(async (userId, request) => ({
  data: await syncZunderPhoenix(
    userId,
    phoenixSyncSchema.parse(await readJson(request)).weeks,
  ),
}));
