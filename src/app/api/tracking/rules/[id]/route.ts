import { withUser } from "@/lib/tracking/route";
import { deleteRule } from "@/services/capture-rule.service";

export const DELETE = withUser<{ id: string }>(
  async (userId, _request, { id }) => {
    await deleteRule(userId, id);
    return { data: { deleted: id } };
  },
);
