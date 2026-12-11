/**
 * Small helpers shared by the API route handlers.
 */

import { NextResponse, type NextRequest } from "next/server";
import { readShopper } from "../session";
import { OrderError, type Shopper } from "./order-service";

export function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new OrderError(400, "invalid_json", "The request body is not valid JSON.");
  }
}

/** The shopper behind a request. Every request through proxy.ts has a session id. */
export function requireShopper(request: NextRequest): Shopper {
  const { sessionId, username } = readShopper(request.cookies);
  if (!sessionId) throw new OrderError(400, "missing_session", "No shopping session; reload the page and try again.");
  return { sessionId, ...(username && { username }) };
}

/** Turns a known OrderError into its JSON response; anything else is logged and becomes a 500. */
export function handleRouteError(error: unknown): NextResponse {
  if (error instanceof OrderError) return errorResponse(error.status, error.code, error.message);
  console.error("[api] unexpected error", error);
  return errorResponse(500, "internal_error", "Something went wrong. Please try again.");
}
