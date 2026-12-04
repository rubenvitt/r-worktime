import { readJson, withUser } from "@/lib/tracking/route";
import {
  getTimer,
  startTimer,
  stopTimer,
  timerInputSchema,
  timerStopSchema,
} from "@/services/tracking.service";

export const GET = withUser(async (userId) => ({
  data: await getTimer(userId),
}));

/** Startet einen Timer, ein laufender wird vorher gestoppt. */
export const POST = withUser(async (userId, request) => {
  const input = timerInputSchema.parse(await readJson(request));
  return { data: await startTimer(userId, input), status: 201 };
});

/**
 * Stoppt den laufenden Timer und legt den Eintrag an. Query: end=<ISO> für ein
 * abweichendes Ende, discard=1 zum Verwerfen ohne Eintrag.
 */
export const DELETE = withUser(async (userId, request) => {
  const params = new URL(request.url).searchParams;
  const options = timerStopSchema.parse({
    end: params.get("end") ?? undefined,
    discard: params.get("discard") === "1" || undefined,
  });
  return { data: await stopTimer(userId, options) };
});
