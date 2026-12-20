/**
 * Is a canary fix switched on for this visitor?
 *
 * AcesoLoop ships an approved fix behind the PostHog flag of its route (`flagKey` in
 * .aceso/product.yaml) and turns the flag on for a growing share of visitors. Fixed code asks
 * `isFixEnabled(flagKey)` and takes the fixed path when it is true:
 *
 * - the PostHog flag is on for this visitor (`true`, or any variant other than "control"; the
 *   same rule as the `aceso_cohort` label in lib/canary-cohort.ts, so a visitor labelled
 *   `canary` runs the fix and one labelled `control` does not); or
 * - the key is listed in `ACESO_FIX_FLAGS`, for test and proof runs only. The repair's e2e and
 *   preview journeys set `ACESO_FIX_FLAGS=<flagKey>[,<flagKey>...]` so they run the fixed path
 *   without a flag in PostHog. The Playwright fixture (tests/e2e/fixtures.ts) passes it to the
 *   page as `window.__ACESO_FIX_FLAGS__`, and it is honoured only on synthetic (test) traffic.
 *
 * With neither set it is false, so code behind it behaves exactly as before. Browser only:
 * PostHog runs in the browser here, so on the server it is always false.
 */
import posthog from "posthog-js";
import { cohortFromFlagValue } from "@/lib/canary-cohort";

declare global {
  interface Window {
    /** Set by the Playwright fixture from ACESO_FIX_FLAGS (test and proof runs only). */
    __ACESO_FIX_FLAGS__?: unknown;
  }
}

const FLAG_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

/** `ACESO_FIX_FLAGS` as a list of flag keys: comma-separated, blanks and bad keys dropped. */
export function parseFixFlags(raw: unknown): string[] {
  const parts = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  return [
    ...new Set(
      parts
        .filter((p): p is string => typeof p === "string")
        .map((p) => p.trim())
        .filter((p) => FLAG_KEY.test(p))
    ),
  ];
}

/** True when the test or proof run forced this fix on (synthetic traffic only). */
export function isForcedByTestRun(flagKey: string): boolean {
  if (typeof window === "undefined" || !window.__ACESO_SYNTHETIC__) return false;
  return parseFixFlags(window.__ACESO_FIX_FLAGS__).includes(flagKey);
}

/** True when PostHog has the flag on for this visitor. Never sends `$feature_flag_called`. */
export function isFlagOnInPosthog(flagKey: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (!(posthog as unknown as { __loaded?: boolean }).__loaded) return false;
    return cohortFromFlagValue(posthog.getFeatureFlag(flagKey, { send_event: false })) === "canary";
  } catch {
    return false;
  }
}

export function isFixEnabled(flagKey: string): boolean {
  return isForcedByTestRun(flagKey) || isFlagOnInPosthog(flagKey);
}
