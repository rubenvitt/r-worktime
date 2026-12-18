import { z } from "zod";
import { readJson, withSessionUser } from "@/lib/tracking/route";
import {
  connectSkoda,
  disconnectSkoda,
  getSkodaStatus,
  setSkodaSyncEnabled,
  skodaConnectSchema,
} from "@/services/skoda-sync.service";

// Nur Browser-Session: Zugangsdaten verwaltet man in den Einstellungen, nicht per Token.

export const GET = withSessionUser(async (userId) => ({
  data: await getSkodaStatus(userId),
}));

/** Anmelden (E-Mail, Passwort); das Passwort wird nicht gespeichert. */
export const POST = withSessionUser(async (userId, request) => {
  const { email, password } = skodaConnectSchema.parse(await readJson(request));
  return { data: await connectSkoda(userId, email, password) };
});

export const PATCH = withSessionUser(async (userId, request) => {
  const { syncEnabled } = z
    .object({ syncEnabled: z.boolean() })
    .parse(await readJson(request));
  return { data: await setSkodaSyncEnabled(userId, syncEnabled) };
});

export const DELETE = withSessionUser(async (userId) => {
  await disconnectSkoda(userId);
  return { data: await getSkodaStatus(userId) };
});
