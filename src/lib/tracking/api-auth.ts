// Anmeldung für die Erfassungs-API: Bearer-Token (API, MCP) oder Browser-Session.

import { createHash, randomBytes } from "node:crypto";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const TOKEN_PREFIX = "rwt_";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

function bearerOf(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

/**
 * userId des Aufrufers oder null. Ein mitgeschickter, aber ungültiger Token
 * fällt bewusst nicht auf die Session zurück.
 */
export async function authenticate(request: Request): Promise<string | null> {
  const token = bearerOf(request);
  if (token) {
    if (!token.startsWith(TOKEN_PREFIX)) return null;
    const row = await prisma.apiToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { id: true, userId: true },
    });
    if (!row) return null;
    await prisma.apiToken.update({
      where: { id: row.id },
      data: { lastUsedAt: new Date() },
    });
    return row.userId;
  }
  const session = await auth();
  return session?.user?.id ?? null;
}
