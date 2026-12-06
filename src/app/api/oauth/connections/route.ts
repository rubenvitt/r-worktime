import { listConnections } from "@/lib/oauth/oauth";
import { withSessionUser } from "@/lib/tracking/route";

export const GET = withSessionUser(async (userId) => ({
  data: await listConnections(userId),
}));
