import { withUser } from "@/lib/tracking/route";
import { listProjects } from "@/services/tracking.service";

export const GET = withUser(async (userId) => ({
  data: await listProjects(userId),
}));
