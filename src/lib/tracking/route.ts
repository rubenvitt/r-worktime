// Gemeinsamer Rahmen der Erfassungs-Routen: Anmeldung, Antwortformat, Fehler.

import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { auth } from "@/lib/auth";
import { authenticate } from "@/lib/tracking/api-auth";
import { TrackingError } from "@/services/tracking.service";

type Context<P> = { params: Promise<P> };
type Handler<P> = (
  userId: string,
  request: Request,
  params: P,
) => Promise<{ data: unknown; status?: number }>;

export function errorResponse(error: unknown) {
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    const field = issue?.path.join(".");
    return NextResponse.json(
      {
        success: false,
        error: field ? `${field}: ${issue.message}` : issue?.message,
      },
      { status: 400 },
    );
  }
  if (error instanceof TrackingError) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: error.status },
    );
  }
  console.error("Erfassungs-API:", error);
  return NextResponse.json(
    { success: false, error: "Interner Fehler" },
    { status: 500 },
  );
}

function wrap<P>(
  resolveUser: (request: Request) => Promise<string | null>,
  handler: Handler<P>,
) {
  return async (request: Request, context: Context<P>) => {
    const userId = await resolveUser(request);
    if (!userId) {
      return NextResponse.json(
        { success: false, error: "Nicht angemeldet" },
        { status: 401 },
      );
    }
    try {
      const { data, status } = await handler(
        userId,
        request,
        await context.params,
      );
      return NextResponse.json(
        { success: true, data },
        { status: status ?? 200 },
      );
    } catch (error) {
      return errorResponse(error);
    }
  };
}

/** Session oder Bearer-Token. */
export function withUser<P = Record<string, never>>(handler: Handler<P>) {
  return wrap(authenticate, handler);
}

/** Nur Browser-Session, z. B. zum Verwalten der Tokens selbst. */
export function withSessionUser<P = Record<string, never>>(
  handler: Handler<P>,
) {
  return wrap(async () => (await auth())?.user?.id ?? null, handler);
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new TrackingError("Ungültiges JSON", 400);
  }
}

/** from/to aus der Query, Standard: heute (Berlin). */
export function rangeParams(request: Request, today: string) {
  const params = new URL(request.url).searchParams;
  const from = params.get("from") ?? today;
  return { from, to: params.get("to") ?? from };
}
