/**
 * Canary cohort label (`aceso_cohort`) for analytics events.
 *
 * AcesoLoop releases an approved fix gradually behind a PostHog feature flag, one flag per
 * route (`flagKey` in .aceso/product.yaml). Its canary engine compares visitors who get the
 * flag ("canary") with those who do not ("control") by grouping events on `aceso_cohort`
 * (ACESO packages/release/cohort_counts.py). This module decides that label:
 *
 * - The flag is the one of the route the event was sent from, so a checkout event is judged
 *   by the checkout flag only. Events on a route without a flag carry no label.
 * - A flag that is on (or any variant other than "control") is `canary`; one that is off, or
 *   the "control" variant, is `control`.
 * - No flag value (the flag does not exist, or PostHog has not loaded flags yet) means no
 *   label at all: the event is exactly what it was before this module.
 *
 * PostHog keeps a flag's value per visitor (a rollout hashes the distinct id), so the label
 * is stable for a visitor while the rollout stays the same; a rollout that grows only moves
 * control visitors to canary, never back.
 */

/** Routes with a canary flag. Must match .aceso/product.yaml (a unit test checks it). */
export const CANARY_ROUTE_FLAGS: ReadonlyArray<{ path: string; flagKey: string }> = [
  { path: "/checkout", flagKey: "aceso-canary-checkout" },
  { path: "/search", flagKey: "aceso-canary-search" },
];

export type CanaryCohort = "canary" | "control";

export const COHORT_PROPERTY = "aceso_cohort";
/** The flag the label came from, so two flags live at once cannot be confused. */
export const COHORT_FLAG_PROPERTY = "aceso_cohort_flag";

/** The flag of the route a path belongs to (`/checkout` and `/checkout/...`), if any. */
export function flagKeyForPath(pathname: string | null | undefined): string | undefined {
  if (!pathname) return undefined;
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  const route = CANARY_ROUTE_FLAGS.find(
    (r) => path === r.path || path.startsWith(`${r.path}/`)
  );
  return route?.flagKey;
}

/** A flag value as a cohort; undefined when there is no value to judge by. */
export function cohortFromFlagValue(value: unknown): CanaryCohort | undefined {
  if (value === true) return "canary";
  if (value === false) return "control";
  if (typeof value === "string" && value.length > 0) {
    return value === "control" ? "control" : "canary";
  }
  return undefined;
}

/** Reads one flag without side effects (no `$feature_flag_called` event). */
export type FlagReader = (flagKey: string) => unknown;

/** The cohort properties for an event sent from `pathname`, or {} when there are none. */
export function cohortProperties(
  pathname: string | null | undefined,
  readFlag: FlagReader
): Record<string, string> {
  const flagKey = flagKeyForPath(pathname);
  if (!flagKey) return {};
  let value: unknown;
  try {
    value = readFlag(flagKey);
  } catch {
    return {};
  }
  const cohort = cohortFromFlagValue(value);
  return cohort ? { [COHORT_PROPERTY]: cohort, [COHORT_FLAG_PROPERTY]: flagKey } : {};
}

/** The path an event was sent from: its `$current_url`, else the page's location. */
export function eventPathname(properties: Record<string, unknown> | undefined): string | undefined {
  const url = properties?.["$current_url"];
  if (typeof url === "string" && url) {
    try {
      return new URL(url).pathname;
    } catch {
      // fall through to the page's own location
    }
  }
  return typeof window !== "undefined" ? window.location.pathname : undefined;
}

interface CaptureLike {
  properties?: Record<string, unknown>;
}

/**
 * PostHog `before_send` hook: adds the cohort to every event (custom events, page views,
 * autocapture and `$exception`). It never drops an event and never throws.
 */
export function withCohort<T extends CaptureLike | null>(event: T, readFlag: FlagReader): T {
  if (!event) return event;
  try {
    const properties = event.properties ?? {};
    // An event that already carries a label (trackEvent adds it) keeps it.
    if (properties[COHORT_PROPERTY]) return event;
    const extra = cohortProperties(eventPathname(properties), readFlag);
    if (Object.keys(extra).length === 0) return event;
    return { ...event, properties: { ...properties, ...extra } } as T;
  } catch {
    return event;
  }
}

export interface PosthogBootstrap {
  distinctID: string;
  isIdentifiedID?: boolean;
  featureFlags?: Record<string, boolean | string>;
}

/**
 * The bootstrap a synthetic shopper brings (the traffic generator's canary mode sets
 * `window.__ACESO_POSTHOG_BOOTSTRAP__` before the page loads), so one synthetic identity
 * keeps its distinct id, and so its group, on every visit. Only synthetic traffic may use it;
 * anything malformed is ignored.
 */
export function syntheticBootstrap(raw: unknown, isSynthetic: boolean): PosthogBootstrap | undefined {
  if (!isSynthetic || !raw || typeof raw !== "object") return undefined;
  const candidate = raw as Record<string, unknown>;
  const distinctID = candidate.distinctID;
  if (typeof distinctID !== "string" || !/^synthetic-[A-Za-z0-9_-]{1,64}$/.test(distinctID)) {
    return undefined;
  }
  const flags: Record<string, boolean | string> = {};
  const rawFlags = candidate.featureFlags;
  if (rawFlags && typeof rawFlags === "object") {
    for (const [key, value] of Object.entries(rawFlags as Record<string, unknown>)) {
      if (typeof value === "boolean" || (typeof value === "string" && value.length > 0)) {
        flags[key] = value;
      }
    }
  }
  return {
    distinctID,
    isIdentifiedID: false,
    ...(Object.keys(flags).length > 0 ? { featureFlags: flags } : {}),
  };
}
