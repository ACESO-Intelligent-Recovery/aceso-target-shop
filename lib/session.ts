/**
 * Cookies that identify a shopper. The proxy (proxy.ts) gives every browser a
 * session id; the login page sets the signed-in account.
 */

import { findUserByEmailOrUsername } from "./users";

export const SESSION_COOKIE = "lab_sid";
export const USER_COOKIE = "aceso_user";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
export const LOCALE_COOKIE = "lab_locale";
/** Language prefixes: /fr/cart is the cart for a French-speaking shopper. */
export const LOCALES: Record<string, string> = { fr: "fr-FR", de: "de-DE" };

const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidSessionId(value: string | undefined): value is string {
  return typeof value === "string" && SESSION_ID_PATTERN.test(value);
}

/** The synthetic account named by the aceso_user cookie, or undefined if it is not one. */
export function signedInUsername(cookieValue: string | undefined): string | undefined {
  if (!cookieValue) return undefined;
  return findUserByEmailOrUsername(cookieValue)?.username;
}

interface CookieReader {
  get(name: string): { value: string } | undefined;
}

export function readShopper(cookies: CookieReader): { sessionId?: string; username?: string; locale?: string } {
  const sessionId = cookies.get(SESSION_COOKIE)?.value;
  const username = signedInUsername(cookies.get(USER_COOKIE)?.value);
  const locale = cookies.get(LOCALE_COOKIE)?.value;
  return {
    ...(isValidSessionId(sessionId) && { sessionId }),
    ...(username && { username }),
    ...(locale && Object.values(LOCALES).includes(locale) && { locale }),
  };
}

/** Only same-site paths may be used as a post-login destination. */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  return next;
}
