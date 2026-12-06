import { NextResponse } from "next/server";
import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth.config";
import { safeCallback } from "@/lib/safe-callback";

const { auth } = NextAuth(authConfig);

export default auth((req) => {
  const isLoggedIn = !!req.auth;
  const isAuthPage =
    req.nextUrl.pathname.startsWith("/login") ||
    req.nextUrl.pathname.startsWith("/register");
  const isPublicPage = req.nextUrl.pathname === "/";
  const isApiRoute = req.nextUrl.pathname.startsWith("/api");
  // OAuth-Metadaten (RFC 8414, RFC 9728) sind öffentlich
  const isWellKnown = req.nextUrl.pathname.startsWith("/.well-known/");

  // API Routes handhaben
  if (isApiRoute || isWellKnown) {
    return NextResponse.next();
  }

  // Wenn nicht eingeloggt und versucht geschützte Seite zu besuchen
  if (!isLoggedIn && !isAuthPage && !isPublicPage) {
    // Nach dem Login zurück, etwa zur OAuth-Zustimmung
    const login = new URL("/login", req.url);
    login.searchParams.set(
      "callbackUrl",
      req.nextUrl.pathname + req.nextUrl.search,
    );
    return NextResponse.redirect(login);
  }

  // Wenn eingeloggt und versucht Auth-Seite zu besuchen
  if (isLoggedIn && isAuthPage) {
    return NextResponse.redirect(
      new URL(
        safeCallback(req.nextUrl.searchParams.get("callbackUrl")),
        req.url,
      ),
    );
  }

  return NextResponse.next();
});

export const config = {
  // Icons und Manifest müssen ohne Login abrufbar sein, sonst scheitert die PWA-Installation
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|manifest.webmanifest|icons/).*)",
  ],
};
