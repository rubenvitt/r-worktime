import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { generateToken, hashToken } from "@/lib/tracking/api-auth";
import { readJson, withSessionUser } from "@/lib/tracking/route";

const tokenSelect = {
  id: true,
  name: true,
  hint: true,
  lastUsedAt: true,
  createdAt: true,
} as const;

export const GET = withSessionUser(async (userId) => ({
  data: await prisma.apiToken.findMany({
    where: { userId },
    select: tokenSelect,
    orderBy: { createdAt: "desc" },
  }),
}));

/** Legt einen Token an; der Klartext steht nur in dieser Antwort. */
export const POST = withSessionUser(async (userId, request) => {
  const { name } = z
    .object({ name: z.string().trim().min(1).max(100) })
    .parse(await readJson(request));
  const token = generateToken();
  const row = await prisma.apiToken.create({
    data: { userId, name, tokenHash: hashToken(token), hint: token.slice(-4) },
    select: tokenSelect,
  });
  return { data: { ...row, token }, status: 201 };
});
