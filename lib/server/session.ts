/**
 * Signed guest session ids (the lab_sid cookie). Server-only: uses node:crypto.
 *
 * The cookie holds "<uuid>.<signature>". The signature is an HMAC over the id and
 * the signed-in account (empty for a guest), so:
 * - a browser cannot pick its own session id: an id the server did not sign is
 *   replaced with a new one;
 * - signing in, signing out or switching account changes the account part, so the
 *   old cookie no longer verifies and the proxy issues a new id (rotation).
 *
 * The secret comes from LAB_SESSION_SECRET. Without it a fixed development secret
 * is used; it is public in this repository, so set LAB_SESSION_SECRET on every
 * deployed environment.
 */

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { SESSION_COOKIE, USER_COOKIE, isValidSessionId, signedInUsername } from "../session";

/** DEV ONLY. Used when LAB_SESSION_SECRET is not set. Never rely on it in production. */
export const DEV_ONLY_SESSION_SECRET = "lab-shop-dev-only-session-secret-NOT-FOR-PRODUCTION";
const MIN_SECRET_LENGTH = 16;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function sessionSecret(env: Record<string, string | undefined> = process.env): string {
  const configured = env.LAB_SESSION_SECRET?.trim();
  return configured && configured.length >= MIN_SECRET_LENGTH ? configured : DEV_ONLY_SESSION_SECRET;
}

function signature(sessionId: string, username: string | undefined, secret: string): string {
  return createHmac("sha256", secret)
    .update(`lab_sid.v1|${sessionId.toLowerCase()}|${username ?? ""}`)
    .digest("base64url");
}

/** The cookie value for a session id, bound to the signed-in account (if any). */
export function signSessionId(sessionId: string, username?: string, secret: string = sessionSecret()): string {
  return `${sessionId}.${signature(sessionId, username, secret)}`;
}

/** The session id in a cookie value, if the server signed it for this account; else undefined. */
export function verifySessionToken(
  token: string | undefined,
  username?: string,
  secret: string = sessionSecret()
): string | undefined {
  if (typeof token !== "string") return undefined;
  const dot = token.indexOf(".");
  if (dot < 0) return undefined;
  const sessionId = token.slice(0, dot);
  const given = token.slice(dot + 1);
  if (!isValidSessionId(sessionId) || !SIGNATURE_PATTERN.test(given)) return undefined;
  const expected = Buffer.from(signature(sessionId, username, secret));
  const actual = Buffer.from(given);
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? sessionId : undefined;
}

/** A new signed session cookie value for this account (or a guest). */
export function issueSessionToken(username?: string, secret: string = sessionSecret()): string {
  return signSessionId(randomUUID(), username, secret);
}

interface CookieReader {
  get(name: string): { value: string } | undefined;
}

/** The shopper behind a request: the verified session id and the signed-in account. */
export function readShopper(cookies: CookieReader): { sessionId?: string; username?: string } {
  const username = signedInUsername(cookies.get(USER_COOKIE)?.value);
  const sessionId = verifySessionToken(cookies.get(SESSION_COOKIE)?.value, username);
  return {
    ...(sessionId && { sessionId }),
    ...(username && { username }),
  };
}
