import { NextResponse } from "next/server";
import { OAuthError, registerClient } from "@/lib/oauth/oauth";
import { rateLimit } from "@/lib/rate-limit";

const limit = rateLimit({ windowMs: 60 * 60 * 1000, max: 10 });

// RFC 7591, offen für jeden: Ein Client allein bekommt noch keinen Zugriff,
// dafür muss der Nutzer angemeldet zustimmen.
export async function POST(request: Request) {
  const limited = await limit(
    request,
    `oauth-register:${request.headers.get("x-forwarded-for") ?? "local"}`,
  );
  if (limited) return limited;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: "invalid_client_metadata",
        error_description: "Ungültiges JSON",
      },
      { status: 400 },
    );
  }
  try {
    const client = await registerClient(body);
    return NextResponse.json(
      {
        client_id: client.id,
        client_name: client.name,
        redirect_uris: client.redirectUris,
        client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof OAuthError) {
      return NextResponse.json(
        { error: error.error, error_description: error.description },
        { status: error.status },
      );
    }
    throw error;
  }
}
