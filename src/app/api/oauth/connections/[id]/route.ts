import { disconnectClient } from "@/lib/oauth/oauth";
import { withSessionUser } from "@/lib/tracking/route";

export const DELETE = withSessionUser<{ id: string }>(
  async (userId, _request, { id }) => {
    await disconnectClient(userId, id);
    return { data: { disconnected: id } };
  },
);
