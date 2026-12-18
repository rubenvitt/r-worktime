import { withSessionUser } from "@/lib/tracking/route";
import {
  getSkodaStatus,
  sanitizeSkodaError,
  syncSkodaForUser,
} from "@/services/skoda-sync.service";
import { TrackingError } from "@/services/tracking.service";

/** Jetzt abholen; Fehler stehen danach auch im Status. */
export const POST = withSessionUser(async (userId) => {
  try {
    await syncSkodaForUser(userId);
  } catch (error) {
    if (error instanceof TrackingError) throw error;
    throw new TrackingError(sanitizeSkodaError(error), 502);
  }
  return { data: await getSkodaStatus(userId) };
});
