import { berlinTodayKey } from "@/lib/dates";
import { rangeParams, readJson, withUser } from "@/lib/tracking/route";
import {
  createEntry,
  entryInputSchema,
  listEntries,
  rangeSchema,
} from "@/services/tracking.service";

export const GET = withUser(async (userId, request) => {
  const { from, to } = rangeSchema.parse(
    rangeParams(request, berlinTodayKey()),
  );
  return { data: await listEntries(userId, from, to) };
});

export const POST = withUser(async (userId, request) => {
  const input = entryInputSchema.parse(await readJson(request));
  return { data: await createEntry(userId, input), status: 201 };
});
