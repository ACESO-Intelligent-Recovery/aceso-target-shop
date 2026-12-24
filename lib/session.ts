/**
 * Cookies that identify a shopper. The proxy (proxy.ts) gives every browser a
 * signed session id (see lib/server/session.ts); the login page sets the
 * signed-in account. This module is also used in the browser, so it must not
 * import server-only code.
 */

import { findUserByEmailOrUsername } from "./users";

export const SESSION_COOKIE = "lab_sid";
export const USER_COOKIE = "aceso_user";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a value has the shape of a session id (a UUID). It says nothing about who issued it. */
export function isValidSessionId(value: string | undefined): value is string {
  return typeof value === "string" && SESSION_ID_PATTERN.test(value);
}

/** The synthetic account named by the aceso_user cookie, or undefined if it is not one. */
export function signedInUsername(cookieValue: string | undefined): string | undefined {
  if (!cookieValue) return undefined;
  return findUserByEmailOrUsername(cookieValue)?.username;
}

// Only used to resolve a relative path; never fetched or shown.
const NEXT_PATH_BASE = "http://next-path.invalid";

function hasUnsafeCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    // Control characters and space (browsers drop or rewrite them while parsing a
    // URL), DEL, and backslash (browsers read it as "/").
    if (code < 0x21 || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

/** Only same-site paths may be used as a post-login destination. */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || hasUnsafeCharacter(next)) return fallback;
  let url: URL;
  try {
    url = new URL(next, NEXT_PATH_BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== NEXT_PATH_BASE) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}
