import { NextResponse } from "next/server";
import { exchangeCode, OAuthError, refreshTokens } from "@/lib/oauth/oauth";

const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

export async function POST(request: Request) {
  let form: URLSearchParams;
  try {
    form = new URLSearchParams(await request.text());
  } catch {
    form = new URLSearchParams();
  }
  try {
    const grant = form.get("grant_type");
    const body =
      grant === "authorization_code"
        ? await exchangeCode(form, request)
        : grant === "refresh_token"
          ? await refreshTokens(form)
          : null;
    if (!body) {
      throw new OAuthError(
        "unsupported_grant_type",
        "Unterstützt: authorization_code, refresh_token",
      );
    }
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof OAuthError) {
      return NextResponse.json(
        { error: error.error, error_description: error.description },
        { status: error.status, headers: NO_STORE },
      );
    }
    throw error;
  }
}
