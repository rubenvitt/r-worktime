import { NextResponse } from "next/server";
import { authenticate } from "@/lib/tracking/api-auth";
import { handleRpc } from "@/lib/tracking/mcp";

// Nur mit Bearer-Token: Ein MCP-Client schickt nie das Session-Cookie,
// und so kann keine fremde Seite den Endpunkt mit der Browser-Session ansprechen.
export async function POST(request: Request) {
  const userId = request.headers.has("authorization")
    ? await authenticate(request)
    : null;
  if (!userId) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "Nicht angemeldet" },
      },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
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
