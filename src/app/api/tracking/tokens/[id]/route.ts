import { prisma } from "@/lib/prisma";
import { withSessionUser } from "@/lib/tracking/route";
import { TrackingError } from "@/services/tracking.service";

export const DELETE = withSessionUser<{ id: string }>(
  async (userId, _request, { id }) => {
    const { count } = await prisma.apiToken.deleteMany({
      where: { id, userId },
    });
    if (count === 0) throw new TrackingError("Token nicht gefunden", 404);
    return { data: { deleted: id } };
  },
);
