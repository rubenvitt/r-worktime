import { z } from "zod";
import { readJson, withUser } from "@/lib/tracking/route";
import { createProject, listProjects } from "@/services/project.service";

const createSchema = z.object({
  name: z.string().max(200),
  parentId: z.string().nullish(),
  color: z.string().max(20).nullish(),
  /** Lebensbereich; nur bei obersten Projekten */
  areaId: z.string().nullish(),
});

export const GET = withUser(async (userId, request) => ({
  data: await listProjects(userId, {
    includeArchived: new URL(request.url).searchParams.get("archived") === "1",
  }),
}));

export const POST = withUser(async (userId, request) => ({
  data: await createProject(
    userId,
    createSchema.parse(await readJson(request)),
  ),
  status: 201,
}));
