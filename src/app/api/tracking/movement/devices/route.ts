import { withUser } from "@/lib/tracking/route";
import { movementDevices } from "@/services/movement.service";

/** Welche Geräte Punkte schicken und wann zuletzt. */
export const GET = withUser(async (userId) => ({
  data: await movementDevices(userId),
}));
