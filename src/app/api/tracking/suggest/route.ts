import { readJson, withUser } from "@/lib/tracking/route";
import {
  suggestEntry,
  suggestRequestSchema,
} from "@/services/entry-suggestion.service";

/** KI-Vorschlag für Titel, Projekt und Notiz eines Zeitraums. */
export const POST = withUser(async (userId, request) => ({
  data: await suggestEntry(
    userId,
    suggestRequestSchema.parse(await readJson(request)),
  ),
}));
