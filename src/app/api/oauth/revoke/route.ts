import { revokeToken } from "@/lib/oauth/oauth";

// RFC 7009: immer 200, auch für unbekannte Tokens
export async function POST(request: Request) {
  const token = new URLSearchParams(await request.text()).get("token");
  if (token) await revokeToken(token);
  return new Response(null, { status: 200 });
}
