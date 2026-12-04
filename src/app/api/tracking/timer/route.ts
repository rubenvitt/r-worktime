import { readJson, withUser } from "@/lib/tracking/route";
import {
  getTimer,
  startTimer,
  stopTimer,
  timerInputSchema,
} from "@/services/tracking.service";

export const GET = withUser(async (userId) => ({
  data: await getTimer(userId),
}));

/** Startet einen Timer, ein laufender wird vorher gestoppt. */
export const POST = withUser(async (userId, request) => {
  const input = timerInputSchema.parse(await readJson(request));
  return { data: await startTimer(userId, input), status: 201 };
});

/** Stoppt den laufenden Timer und legt den Eintrag an. */
export const DELETE = withUser(async (userId) => ({
  data: await stopTimer(userId),
}));
