import { readJson, withUser } from "@/lib/tracking/route";
import {
  importJournalFiles,
  journalUploadSchema,
} from "@/services/journal.service";

/** Tagesdateien des Session-Journals vom lokalen Agenten. */
export const POST = withUser(async (userId, request) => {
  const { files } = journalUploadSchema.parse(await readJson(request));
  return { data: await importJournalFiles(userId, files), status: 201 };
});
