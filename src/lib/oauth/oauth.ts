// OAuth 2.1 Authorization Server für den MCP-Endpunkt (claude.ai, Claude Code),
// nach dem Muster von Zunder: öffentliche Clients per dynamischer Registrierung
// (RFC 7591), Authorization Code mit PKCE S256, rotierende Refresh-Tokens.
// Codes und Tokens liegen nur als SHA-256 in der Datenbank.

import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";

// Wie die API-Tokens, aber ohne next-auth im Importbaum (Tests)
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export const ACCESS_TOKEN_PREFIX = "rwo_";
const REFRESH_TOKEN_PREFIX = "rwr_";
const CODE_PREFIX = "rwc_";

const MINUTE = 60 * 1000;
export const CODE_TTL_MS = 5 * MINUTE;
export const ACCESS_TOKEN_TTL_MS = 60 * MINUTE;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * MINUTE;
// Registriert, aber nie benutzt: nach 30 Minuten weg, damit offene
// Registrierung die Tabelle nicht füllt.
const UNUSED_CLIENT_MS = 30 * MINUTE;
const MAX_CLIENTS = 500;
export const MAX_REDIRECT_URIS = 10;
const MAX_REDIRECT_URI_LEN = 2000;
const MAX_CLIENT_NAME_CHARS = 100;
export const MAX_STATE_LEN = 2048;
export const MAX_SCOPE_LEN = 1000;

export class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
  }
}

/** Öffentliche Basis-URL: NEXTAUTH_URL/AUTH_URL, sonst die der Anfrage. */
export function issuer(request: Request): string {
  const configured = process.env.NEXTAUTH_URL ?? process.env.AUTH_URL;
  return new URL(configured ?? request.url).origin;
}

export function mcpResource(request: Request): string {
  return `${issuer(request)}/api/mcp`;
}

export function resourceMetadataUrl(request: Request): string {
  return `${issuer(request)}/.well-known/oauth-protected-resource/api/mcp`;
}

/** Ressourcen-URI ohne Query, Fragment und abschließenden Slash, sonst null. */
export function normalizeResource(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    return null;
  }
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
}

function isLoopback(url: URL): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

/** Fehlermeldung oder null, wenn die Redirect-URI zulässig ist. */
export function redirectUriProblem(raw: string): string | null {
  if (raw.length > MAX_REDIRECT_URI_LEN) {
    return `Redirect-URI ist länger als ${MAX_REDIRECT_URI_LEN} Zeichen`;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `Redirect-URI ist keine URL: ${raw}`;
  }
  if (url.hash) return "Redirect-URI darf kein Fragment enthalten";
  if (url.username || url.password) {
    return "Redirect-URI darf keine Zugangsdaten enthalten";
  }
  if (url.protocol === "https:" && url.hostname) return null;
  if (url.protocol === "http:" && isLoopback(url)) return null;
  return `Redirect-URI muss https sein (oder http auf localhost): ${raw}`;
}

/** Exakt gleich, oder Loopback mit beliebigem Port (RFC 8252, 7.3). */
export function redirectUriMatches(
  registered: string,
  requested: string,
): boolean {
  if (registered === requested) return true;
  try {
    const r = new URL(registered);
    const q = new URL(requested);
    return (
      r.protocol === "http:" &&
      q.protocol === "http:" &&
      isLoopback(r) &&
      r.hostname === q.hostname &&
      r.pathname === q.pathname &&
      r.search === q.search &&
      !q.hash &&
      !q.username &&
      !q.password
    );
  } catch {
    return false;
  }
}

/** PKCE-Challenge oder -Verifier: 43–128 Zeichen aus [A-Za-z0-9-._~]. */
export function isPkceValue(value: string): boolean {
  return /^[A-Za-z0-9\-._~]{43,128}$/.test(value);
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

function secret(prefix: string): string {
  return prefix + randomBytes(32).toString("base64url");
}

// ----- Registrierung --------------------------------------------------------

export interface RegisteredClient {
  id: string;
  name: string;
  redirectUris: string[];
  createdAt: Date;
}

export async function registerClient(body: unknown): Promise<RegisteredClient> {
  const input = (body ?? {}) as Record<string, unknown>;
  const uris = input.redirect_uris;
  if (
    !Array.isArray(uris) ||
    uris.length === 0 ||
    uris.length > MAX_REDIRECT_URIS ||
    !uris.every((uri) => typeof uri === "string")
  ) {
    throw new OAuthError(
      "invalid_redirect_uri",
      `redirect_uris braucht 1 bis ${MAX_REDIRECT_URIS} URIs`,
    );
  }
  for (const uri of uris) {
    const problem = redirectUriProblem(uri);
    if (problem) throw new OAuthError("invalid_redirect_uri", problem);
  }
  const method = input.token_endpoint_auth_method;
  if (method !== undefined && method !== "none") {
    throw new OAuthError(
      "invalid_client_metadata",
      "Nur öffentliche Clients (token_endpoint_auth_method=none)",
    );
  }
  const rawName =
    typeof input.client_name === "string" ? input.client_name.trim() : "";
  const name =
    [...rawName].slice(0, MAX_CLIENT_NAME_CHARS).join("") ||
    "Unbenannter Client";

  await prisma.oAuthClient.deleteMany({
    where: {
      lastUsedAt: null,
      createdAt: { lt: new Date(Date.now() - UNUSED_CLIENT_MS) },
    },
  });
  if ((await prisma.oAuthClient.count()) >= MAX_CLIENTS) {
    throw new OAuthError(
      "temporarily_unavailable",
      "Zu viele registrierte Clients",
      503,
    );
  }
  return prisma.oAuthClient.create({
    data: { name, redirectUris: uris as string[] },
    select: { id: true, name: true, redirectUris: true, createdAt: true },
  });
}

// ----- Autorisierung --------------------------------------------------------

export interface AuthorizeRequest {
  client: { id: string; name: string };
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  resource: string;
  scope: string | null;
}

/**
 * Prüft die Parameter von /oauth/authorize. Fehler vor einer gesicherten
 * Redirect-URI zeigt die Seite selbst an (`redirect: null`), alle späteren
 * gehen an den Client zurück.
 */
export async function validateAuthorize(
  params: URLSearchParams,
  request: Request,
): Promise<
  | { ok: true; value: AuthorizeRequest }
  | {
      ok: false;
      message: string;
      redirect: { uri: string; state: string | null; error: string } | null;
    }
> {
  const client = await prisma.oAuthClient.findUnique({
    where: { id: params.get("client_id") ?? "" },
  });
  if (!client) {
    return {
      ok: false,
      message: "Dieser Client ist bei r-worktime nicht (mehr) registriert.",
      redirect: null,
    };
  }
  const requested = params.get("redirect_uri");
  let redirectUri: string;
  if (requested) {
    if (!client.redirectUris.some((r) => redirectUriMatches(r, requested))) {
      return {
        ok: false,
        message: "Die Redirect-URI ist für diesen Client nicht registriert.",
        redirect: null,
      };
    }
    redirectUri = requested;
  } else if (client.redirectUris.length === 1) {
    redirectUri = client.redirectUris[0];
  } else {
    return { ok: false, message: "redirect_uri fehlt.", redirect: null };
  }
  const state = params.get("state");
  if (state && state.length > MAX_STATE_LEN) {
    return { ok: false, message: "state ist zu lang.", redirect: null };
  }
  const fail = (error: string, message: string) => ({
    ok: false as const,
    message,
    redirect: { uri: redirectUri, state, error },
  });
  if (params.get("response_type") !== "code") {
    return fail(
      "unsupported_response_type",
      "Unterstützt wird nur response_type=code",
    );
  }
  const challenge = params.get("code_challenge") ?? "";
  if (
    params.get("code_challenge_method") !== "S256" ||
    !isPkceValue(challenge)
  ) {
    return fail(
      "invalid_request",
      "PKCE mit code_challenge_method=S256 ist erforderlich",
    );
  }
  const mcp = mcpResource(request);
  const rawResource = params.get("resource");
  if (rawResource !== null && normalizeResource(rawResource) !== mcp) {
    return fail(
      "invalid_target",
      "r-worktime stellt Tokens nur für den eigenen MCP-Endpunkt aus",
    );
  }
  const scope = params.get("scope")?.trim() || null;
  if (scope && scope.length > MAX_SCOPE_LEN) {
    return fail("invalid_scope", "scope ist zu lang");
  }
  return {
    ok: true,
    value: {
      client: { id: client.id, name: client.name },
      redirectUri,
      state,
      codeChallenge: challenge,
      resource: mcp,
      scope,
    },
  };
}

export function clientRedirect(
  redirectUri: string,
  params: Record<string, string | null>,
  request: Request,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== null) url.searchParams.set(key, value);
  }
  url.searchParams.set("iss", issuer(request));
  return url.toString();
}

export async function issueCode(
  userId: string,
  grant: AuthorizeRequest,
): Promise<string> {
  const code = secret(CODE_PREFIX);
  await prisma.oAuthCode.create({
    data: {
      codeHash: hashToken(code),
      clientId: grant.client.id,
      userId,
      redirectUri: grant.redirectUri,
      codeChallenge: grant.codeChallenge,
      resource: grant.resource,
      scope: grant.scope,
      familyId: randomBytes(16).toString("hex"),
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
    },
  });
  return code;
}

// ----- Token-Endpunkt -------------------------------------------------------

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope?: string;
}

interface Family {
  clientId: string;
  userId: string;
  familyId: string;
  resource: string;
  scope: string | null;
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

// Alle Freigabe-Änderungen eines Nutzers für einen Client laufen
// nacheinander: Sonst überlebt ein parallel ausgestellter Token das Trennen
// oder den Widerruf einer Familie.
async function lockGrant(tx: Tx, userId: string, clientId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`oauth:${userId}:${clientId}`}))`;
}

async function issueTokens(tx: Tx, family: Family): Promise<TokenResponse> {
  const access = secret(ACCESS_TOKEN_PREFIX);
  const refresh = secret(REFRESH_TOKEN_PREFIX);
  const now = Date.now();
  await tx.oAuthToken.create({
    data: {
      ...family,
      kind: "access",
      tokenHash: hashToken(access),
      expiresAt: new Date(now + ACCESS_TOKEN_TTL_MS),
    },
  });
  await tx.oAuthToken.create({
    data: {
      ...family,
      kind: "refresh",
      tokenHash: hashToken(refresh),
      expiresAt: new Date(now + REFRESH_TOKEN_TTL_MS),
    },
  });
  await tx.oAuthClient.update({
    where: { id: family.clientId },
    data: { lastUsedAt: new Date(now) },
  });
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_MS / 1000,
    refresh_token: refresh,
    ...(family.scope ? { scope: family.scope } : {}),
  };
}

async function revokeFamily(tx: Tx, familyId: string): Promise<void> {
  await tx.oAuthToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

const invalidGrant = (description: string) =>
  new OAuthError("invalid_grant", description);

// Fehler kommen als Wert aus der Transaktion: Ein geworfener Fehler würde
// den Widerruf nach einer Wiederverwendung mit zurückrollen.
type Outcome = TokenResponse | OAuthError;

function unwrap(outcome: Outcome): TokenResponse {
  if (outcome instanceof OAuthError) throw outcome;
  return outcome;
}

export async function exchangeCode(
  form: URLSearchParams,
  request: Request,
): Promise<TokenResponse> {
  const code = form.get("code") ?? "";
  const verifier = form.get("code_verifier") ?? "";
  const clientId = form.get("client_id") ?? "";
  const redirectUri = form.get("redirect_uri");
  if (!code || !clientId || !isPkceValue(verifier)) {
    throw new OAuthError(
      "invalid_request",
      "code, client_id und code_verifier sind erforderlich",
    );
  }
  const found = await prisma.oAuthCode.findUnique({
    where: { codeHash: hashToken(code) },
    select: { userId: true, clientId: true },
  });
  if (found?.clientId !== clientId) {
    throw invalidGrant("Der Code ist ungültig.");
  }
  const resource = form.get("resource");
  const expected = mcpResource(request);
  return unwrap(
    await prisma.$transaction(async (tx): Promise<Outcome> => {
      await lockGrant(tx, found.userId, clientId);
      const row = await tx.oAuthCode.findUniqueOrThrow({
        where: { codeHash: hashToken(code) },
      });
      // Einmal-Code: Wer ihn zum zweiten Mal vorlegt, verliert auch die
      // Tokens aus dem ersten Tausch (RFC 9700, 4.2.4).
      if (row.usedAt) {
        await revokeFamily(tx, row.familyId);
        return invalidGrant("Der Code wurde schon benutzt.");
      }
      await tx.oAuthCode.update({
        where: { codeHash: row.codeHash },
        data: { usedAt: new Date() },
      });
      if (row.expiresAt.getTime() < Date.now()) {
        return invalidGrant("Der Code ist abgelaufen.");
      }
      if (redirectUri !== null && redirectUri !== row.redirectUri) {
        return invalidGrant("redirect_uri passt nicht zum Code.");
      }
      if (pkceChallenge(verifier) !== row.codeChallenge) {
        return invalidGrant("code_verifier passt nicht zur code_challenge.");
      }
      if (resource !== null && normalizeResource(resource) !== row.resource) {
        return new OAuthError(
          "invalid_target",
          "resource passt nicht zum Code.",
        );
      }
      if (row.resource !== expected) {
        return invalidGrant("Der Code gilt für eine andere Ressource.");
      }
      return issueTokens(tx, {
        clientId: row.clientId,
        userId: row.userId,
        familyId: row.familyId,
        resource: row.resource,
        scope: row.scope,
      });
    }),
  );
}

export async function refreshTokens(
  form: URLSearchParams,
): Promise<TokenResponse> {
  const token = form.get("refresh_token") ?? "";
  const clientId = form.get("client_id") ?? "";
  if (!token.startsWith(REFRESH_TOKEN_PREFIX) || !clientId) {
    throw new OAuthError(
      "invalid_request",
      "refresh_token und client_id sind erforderlich",
    );
  }
  const found = await prisma.oAuthToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { kind: true, userId: true, clientId: true },
  });
  if (found?.kind !== "refresh" || found.clientId !== clientId) {
    throw invalidGrant("Der Refresh-Token ist ungültig.");
  }
  return unwrap(
    await prisma.$transaction(async (tx): Promise<Outcome> => {
      await lockGrant(tx, found.userId, clientId);
      const row = await tx.oAuthToken.findUniqueOrThrow({
        where: { tokenHash: hashToken(token) },
      });
      if (row.revokedAt) {
        return invalidGrant("Der Refresh-Token wurde widerrufen.");
      }
      if (row.usedAt) {
        // Schon rotiert: Jemand spielt einen alten Token ein.
        await revokeFamily(tx, row.familyId);
        return invalidGrant("Der Refresh-Token wurde schon benutzt.");
      }
      await tx.oAuthToken.update({
        where: { id: row.id },
        data: { usedAt: new Date() },
      });
      if (row.expiresAt.getTime() < Date.now()) {
        return invalidGrant("Der Refresh-Token ist abgelaufen.");
      }
      return issueTokens(tx, {
        clientId: row.clientId,
        userId: row.userId,
        familyId: row.familyId,
        resource: row.resource,
        scope: row.scope,
      });
    }),
  );
}

/** RFC 7009: unbekannte Tokens sind kein Fehler. */
export async function revokeToken(token: string): Promise<void> {
  const row = await prisma.oAuthToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      kind: true,
      familyId: true,
      userId: true,
      clientId: true,
    },
  });
  if (!row) return;
  if (row.kind === "refresh") {
    await prisma.$transaction(async (tx) => {
      await lockGrant(tx, row.userId, row.clientId);
      await revokeFamily(tx, row.familyId);
    });
  } else {
    await prisma.oAuthToken.update({
      where: { id: row.id },
      data: { revokedAt: new Date() },
    });
  }
}

/** userId zum Access-Token, wenn er für diesen MCP-Endpunkt gilt. */
export async function verifyAccessToken(
  token: string,
  request: Request,
): Promise<string | null> {
  if (!token.startsWith(ACCESS_TOKEN_PREFIX)) return null;
  const row = await prisma.oAuthToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      kind: true,
      userId: true,
      resource: true,
      expiresAt: true,
      revokedAt: true,
    },
  });
  if (
    row?.kind !== "access" ||
    row.revokedAt ||
    row.expiresAt.getTime() < Date.now() ||
    row.resource !== mcpResource(request)
  ) {
    return null;
  }
  return row.userId;
}

// ----- Verbundene Clients (Einstellungen) -----------------------------------

export async function listConnections(userId: string) {
  const tokens = await prisma.oAuthToken.findMany({
    where: {
      userId,
      kind: "refresh",
      revokedAt: null,
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: {
      familyId: true,
      createdAt: true,
      client: { select: { id: true, name: true, lastUsedAt: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  const byClient = new Map<
    string,
    { id: string; name: string; lastUsedAt: Date | null }
  >();
  for (const t of tokens) byClient.set(t.client.id, t.client);
  return [...byClient.values()];
}

/**
 * Trennt einen Client: alle Tokens des Nutzers für diesen Client widerrufen
 * und noch nicht eingelöste Codes entwerten.
 */
export async function disconnectClient(
  userId: string,
  clientId: string,
): Promise<void> {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await lockGrant(tx, userId, clientId);
    await tx.oAuthToken.updateMany({
      where: { userId, clientId, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.oAuthCode.updateMany({
      where: { userId, clientId, usedAt: null },
      data: { usedAt: now },
    });
  });
}
