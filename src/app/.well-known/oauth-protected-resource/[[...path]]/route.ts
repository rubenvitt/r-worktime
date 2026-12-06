import { NextResponse } from "next/server";
import { issuer, mcpResource } from "@/lib/oauth/oauth";

// RFC 9728; Claude fragt zuerst /.well-known/oauth-protected-resource/api/mcp
export function GET(request: Request) {
  return NextResponse.json(
    {
      resource: mcpResource(request),
      authorization_servers: [issuer(request)],
      bearer_methods_supported: ["header"],
      resource_name: "r-worktime",
    },
    { headers: { "Access-Control-Allow-Origin": "*" } },
  );
}
