/**
 * Next.js proxy (called "middleware" before Next.js 16). Runs before every page
 * and API request:
 * 1. API writes must be JSON and come from this site (415 / 403 otherwise).
 * 2. Account pages need a signed-in shopper; others are sent to /login.
 * 3. Every browser gets a signed session cookie (lab_sid), which the orders API
 *    uses to know whose order is whose. An id the server did not sign is
 *    replaced, and a new id is issued when the signed-in account changes.
 * 4. Every response carries an x-request-id header for tracing.
 */

import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, USER_COOKIE, signedInUsername } from "./lib/session";
import { issueSessionToken, sessionSecret, verifySessionToken } from "./lib/server/session";

export const ACCOUNT_PATHS = ["/orders"];
const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);
const WRITE_METHODS = new Set([...BODY_METHODS, "DELETE"]);

function apiError(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status });
}

/**
 * The host the browser asked for. Next can report nextUrl.host as
 * localhost:<port> even when the shop is served at 127.0.0.1, so use the
 * request's own headers: x-forwarded-host behind a reverse proxy, else Host.
 */
function requestHost(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("host") || request.nextUrl.host;
}

/** Returns a rejection for an API request that must not reach its handler, else null. */
export function checkApiRequest(request: NextRequest): NextResponse | null {
  if (!WRITE_METHODS.has(request.method)) return null;

  const origin = request.headers.get("origin");
  if (origin) {
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = null;
    }
    if (originHost?.toLowerCase() !== requestHost(request).toLowerCase()) {
      return apiError(403, "cross_origin", "Requests from other sites are not allowed.");
    }
  }

  if (BODY_METHODS.has(request.method)) {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("application/json")) {
      return apiError(415, "unsupported_media_type", "Send the request body as application/json.");
    }
  }
  return null;
}

/** Whether the browser reached the shop over https (directly or through a TLS-terminating proxy). */
export function isHttpsRequest(request: NextRequest): boolean {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded) return forwarded === "https";
  return request.nextUrl.protocol === "https:";
}

export function isAccountPath(pathname: string): boolean {
  return ACCOUNT_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const requestId = request.headers.get("x-request-id") || crypto.randomUUID();

  if (pathname.startsWith("/api/")) {
    const rejection = checkApiRequest(request);
    if (rejection) {
      rejection.headers.set("x-request-id", requestId);
      return rejection;
    }
  }

  const username = signedInUsername(request.cookies.get(USER_COOKIE)?.value);
  if (isAccountPath(pathname) && !username) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }

  // Keep the session only if the server signed it for the account signed in now;
  // otherwise (no cookie, forged, or the account changed) issue a new one.
  const existing = request.cookies.get(SESSION_COOKIE)?.value;
  const secret = sessionSecret();
  const sessionToken =
    existing && verifySessionToken(existing, username, secret) ? existing : issueSessionToken(username, secret);
  // Put a new session id on the request too, so the handler of this very request sees it.
  if (sessionToken !== existing) request.cookies.set(SESSION_COOKIE, sessionToken);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("x-request-id", requestId);
  if (sessionToken !== existing) {
    response.cookies.set(SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttpsRequest(request),
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
  }
  return response;
}

export const config = {
  // Everything except build assets and files with an extension (images, icons).
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)"],
};
