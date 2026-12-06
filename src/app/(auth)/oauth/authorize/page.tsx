import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import { auth } from "@/lib/auth";
import { clientRedirect, validateAuthorize } from "@/lib/oauth/oauth";

export const dynamic = "force-dynamic";

const CARD_CLASS =
  "gap-5 border-0 bg-transparent py-0 sm:gap-6 sm:border sm:bg-card sm:py-6";
const CARD_SECTION_CLASS = "px-0 sm:px-6";

// Zustimmungsseite: Ein MCP-Client (claude.ai, Claude Code) bittet um Zugriff.
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") query.set(key, value);
  }
  const raw = query.toString();

  const session = await auth();
  if (!session?.user?.id) {
    redirect(
      `/login?callbackUrl=${encodeURIComponent(`/oauth/authorize?${raw}`)}`,
    );
  }

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost";
  const proto = h.get("x-forwarded-proto") ?? "http";
  const request = new Request(`${proto}://${host}/oauth/authorize`);
  const result = await validateAuthorize(query, request);
  if (!result.ok) {
    if (result.redirect) {
      redirect(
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
    return (
      <Card className={CARD_CLASS}>
        <CardHeader className={CARD_SECTION_CLASS}>
          <h1 className="text-xl font-semibold tracking-[-0.01em]">
            Anfrage ungültig
          </h1>
          <CardDescription>{result.message}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const { client, redirectUri } = result.value;
  const target = new URL(redirectUri);
  const targetLabel = target.host || target.protocol.slice(0, -1);

  return (
    <Card className={CARD_CLASS}>
      <CardHeader className={CARD_SECTION_CLASS}>
        <h1 className="text-xl font-semibold tracking-[-0.01em]">
          Zugriff erlauben?
        </h1>
        <CardDescription>
          <strong className="font-medium text-foreground">{client.name}</strong>{" "}
          möchte über MCP auf deine Zeiteinträge und Aktivitäten zugreifen und
          Einträge anlegen.
        </CardDescription>
      </CardHeader>
      <CardContent className={`${CARD_SECTION_CLASS} space-y-1 text-sm`}>
        <p>
          <span className="text-muted-foreground">Angemeldet als </span>
          {session.user.email}
        </p>
        <p>
          <span className="text-muted-foreground">Zurück an </span>
          {targetLabel}
        </p>
      </CardContent>
      <CardFooter className={`${CARD_SECTION_CLASS} gap-2`}>
        <form method="post" action="/api/oauth/authorize" className="contents">
          <input type="hidden" name="query" value={raw} />
          <Button type="submit" name="decision" value="allow">
            Erlauben
          </Button>
          <Button type="submit" name="decision" value="deny" variant="ghost">
            Ablehnen
          </Button>
        </form>
      </CardFooter>
    </Card>
  );
}
