/**
 * Next.js proxy (called "middleware" before Next.js 16). Runs before every page
 * and API request:
 * 1. API writes must be JSON and come from this site (415 / 403 otherwise).
 * 2. Account pages need a signed-in shopper; others are sent to /login.
 * 3. Every browser gets a session cookie (lab_sid), which the orders API uses
 *    to know whose order is whose.
 * 4. Every response carries an x-request-id header for tracing.
 * 5. A language prefix (/fr/...) serves the page without it and keeps the locale
 *    in lab_locale; short links (LINKS) open the page they point to.
 */

import { NextResponse, type NextRequest } from "next/server";
import {
  LOCALES,
  LOCALE_COOKIE,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  USER_COOKIE,
  isValidSessionId,
  signedInUsername,
} from "./lib/session";

export const ACCOUNT_PATHS = ["/orders"];
const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);
const WRITE_METHODS = new Set([...BODY_METHODS, "DELETE"]);
const LINKS = [{ pattern: /^\/track\/([^/]+)$/, to: (order = "") => `/order-status?order=${encodeURIComponent(order)}` }];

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

export function isAccountPath(pathname: string): boolean {
  return ACCOUNT_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const requestId = request.headers.get("x-request-id") || crypto.randomUUID();
  const [, prefix = "", rest] = /^\/([a-z]{2})(\/.*)?$/.exec(pathname) ?? [];
  const locale = LOCALES[prefix];
  const path = locale ? rest || "/" : pathname;
  const link = LINKS.find((candidate) => candidate.pattern.test(path));
  const target = link ? link.to(link.pattern.exec(pathname)?.[1]) : locale ? `${path}${search}` : null;

  if (pathname.startsWith("/api/")) {
    const rejection = checkApiRequest(request);
    if (rejection) {
      rejection.headers.set("x-request-id", requestId);
      return rejection;
    }
  }

  if (isAccountPath(path) && !signedInUsername(request.cookies.get(USER_COOKIE)?.value)) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }

  const existing = request.cookies.get(SESSION_COOKIE)?.value;
  const sessionId = isValidSessionId(existing) ? existing : crypto.randomUUID();
  // Put a new session id on the request too, so the handler of this very request sees it.
  if (sessionId !== existing) request.cookies.set(SESSION_COOKIE, sessionId);
  if (locale) request.cookies.set(LOCALE_COOKIE, locale);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);
  const response = target
    ? NextResponse.rewrite(new URL(target, request.url), { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("x-request-id", requestId);
  if (locale) response.cookies.set(LOCALE_COOKIE, locale, { sameSite: "lax", path: "/" });
  if (sessionId !== existing) {
    response.cookies.set(SESSION_COOKIE, sessionId, {
      httpOnly: true,
      sameSite: "lax",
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
