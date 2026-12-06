import { NextResponse } from "next/server";
import { resourceMetadataUrl, verifyAccessToken } from "@/lib/oauth/oauth";
import { authenticate } from "@/lib/tracking/api-auth";
import { handleRpc } from "@/lib/tracking/mcp";

// Nur mit Bearer-Token: Ein MCP-Client schickt nie das Session-Cookie,
// und so kann keine fremde Seite den Endpunkt mit der Browser-Session ansprechen.
// OAuth-Access-Token (claude.ai, Claude Code) oder API-Token aus den Einstellungen.
async function caller(request: Request): Promise<string | null> {
  const bearer = request.headers
    .get("authorization")
    ?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!bearer) return null;
  return (
    (await verifyAccessToken(bearer, request)) ?? (await authenticate(request))
  );
}

export async function POST(request: Request) {
  const userId = await caller(request);
  if (!userId) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "Nicht angemeldet" },
      },
      {
        status: 401,
        headers: {
          // Damit findet der Client den Autorisierungsserver (RFC 9728)
          "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadataUrl(request)}"`,
        },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Ungültiges JSON" },
      },
      { status: 400 },
    );
  }

  const messages = Array.isArray(body) ? body : [body];
  const responses = (
    await Promise.all(messages.map((message) => handleRpc(userId, message)))
  ).filter((response) => response !== null);

  if (responses.length === 0) return new Response(null, { status: 202 });
  return NextResponse.json(Array.isArray(body) ? responses : responses[0]);
}

// Kein Server-Sent-Events-Kanal: Der Server schickt nie von sich aus Nachrichten.
export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
