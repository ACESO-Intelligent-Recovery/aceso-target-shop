/**
 * Small helpers shared by the API route handlers.
 */

import { NextResponse, type NextRequest } from "next/server";
import { OrderError, type Shopper } from "./order-service";
import { readShopper } from "./session";

/** The largest JSON body an API route reads. An order is a few hundred bytes. */
export const MAX_JSON_BODY_BYTES = 64 * 1024;

export function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status });
}

function bodyTooLarge(): OrderError {
  return new OrderError(413, "payload_too_large", "The request body is too large.");
}

/** Reads the body as text, stopping as soon as it passes maxBytes. */
async function readBodyText(request: Request, maxBytes: number): Promise<string> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw bodyTooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readJson(request: Request, maxBytes: number = MAX_JSON_BODY_BYTES): Promise<unknown> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw bodyTooLarge();
  let text: string;
  try {
    text = await readBodyText(request, maxBytes);
  } catch (error) {
    if (error instanceof OrderError) throw error;
    throw new OrderError(400, "invalid_json", "The request body is not valid JSON.");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new OrderError(400, "invalid_json", "The request body is not valid JSON.");
  }
}

/** The shopper behind a request. Every request through proxy.ts has a signed session id. */
export function requireShopper(request: NextRequest): Shopper {
  const { sessionId, username } = readShopper(request.cookies);
  if (!sessionId) throw new OrderError(400, "missing_session", "No shopping session; reload the page and try again.");
  return { sessionId, ...(username && { username }) };
}

/** The client address from the proxy headers, if there is one (x-forwarded-for, then x-real-ip). */
export function clientIp(request: Request): string | undefined {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || undefined;
}

/** Turns a known OrderError into its JSON response; anything else is logged and becomes a 500. */
export function handleRouteError(error: unknown): NextResponse {
  if (error instanceof OrderError) return errorResponse(error.status, error.code, error.message);
  console.error("[api] unexpected error", error);
  return errorResponse(500, "internal_error", "Something went wrong. Please try again.");
}
