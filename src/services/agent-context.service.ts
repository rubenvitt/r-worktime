// Kontext für KI-Assistenten: die Regeln des Nutzers fürs Erfassen als ein
// Markdown-Text (Titel, Projekte, Billing, Mindeststunden …). Ersetzt die
// Kontextdateien aus Timing; Assistenten lesen ihn per MCP context_read.

import { z } from "zod";
import { prisma } from "@/lib/prisma";

export const MAX_AGENT_CONTEXT_CHARS = 20_000;

export const agentContextSchema = z.object({
  content: z.string().max(MAX_AGENT_CONTEXT_CHARS),
});

export async function getAgentContext(
  userId: string,
): Promise<{ content: string }> {
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { agentContext: true },
  });
  return { content: settings?.agentContext ?? "" };
}

export async function setAgentContext(
  userId: string,
  content: string,
): Promise<{ content: string }> {
  await prisma.userSettings.upsert({
    where: { userId },
    create: { userId, agentContext: content },
    update: { agentContext: content },
  });
  return { content };
}
