import { auth } from "@/lib/auth";
import {
  clientRedirect,
  issueCode,
  validateAuthorize,
} from "@/lib/oauth/oauth";

function seeOther(location: string) {
  return new Response(null, { status: 303, headers: { Location: location } });
}

// Nur Formular-Posts der eigenen Zustimmungsseite: Origin muss der eigene
// Host sein, sonst könnte eine fremde Seite mit der Session zustimmen.
function sameOrigin(request: Request): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return new Response("Ungültige Herkunft", { status: 403 });
  }
  const session = await auth();
  if (!session?.user?.id) return new Response(null, { status: 401 });

  const form = await request.formData();
  const query = new URLSearchParams(String(form.get("query") ?? ""));
  const result = await validateAuthorize(query, request);
  if (!result.ok) {
    if (!result.redirect) return new Response(result.message, { status: 400 });
    return seeOther(
      clientRedirect(
        result.redirect.uri,
        {
          error: result.redirect.error,
          error_description: result.message,
          state: result.redirect.state,
        },
        request,
      ),
    );
  }
  const grant = result.value;
  if (form.get("decision") !== "allow") {
    return seeOther(
      clientRedirect(
        grant.redirectUri,
        { error: "access_denied", state: grant.state },
        request,
      ),
    );
  }
  const code = await issueCode(session.user.id, grant);
  return seeOther(
    clientRedirect(grant.redirectUri, { code, state: grant.state }, request),
  );
}
