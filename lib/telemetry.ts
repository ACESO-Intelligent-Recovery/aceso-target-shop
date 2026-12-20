/**
 * Telemetry and Anomaly Signal Tracking Client for Aceso Target Shop.
 * Handles PostHog event dispatching with automatic synthetic traffic tagging.
 */

import posthog from "posthog-js";
import { cohortProperties } from "@/lib/canary-cohort";

declare global {
  interface Window {
    __ACESO_SYNTHETIC__?: boolean;
    __ACESO_EVENTS__?: Array<{ event: string; [key: string]: unknown }>;
    posthog?: typeof posthog;
    __ACESO_PREVIEW_CONTEXT__?: { runId?: string };
    /** Set by the traffic generator's canary mode before the page loads (synthetic only). */
    __ACESO_POSTHOG_BOOTSTRAP__?: unknown;
    __ACESO_BUILD_CONTEXT__?: {
      deploymentId: string;
      release: string;
      environment: string;
    };
  }
}

export type FunnelEvent =
  | "search_performed"
  | "product_viewed"
  | "add_to_cart"
  | "checkout_started"
  | "checkout_completed"
  // DL-72: how many products a search showed, so the detector can count searches
  // that show nothing. Sent on its own so search_performed stays as it was.
  | "search_results_viewed";

export interface TelemetryPayload {
  [key: string]: unknown;
}

if (typeof window !== "undefined") {
  window.__ACESO_BUILD_CONTEXT__ = {
    deploymentId: process.env.NEXT_PUBLIC_ACESO_DEPLOYMENT_ID || "local-dev",
    release: process.env.NEXT_PUBLIC_ACESO_RELEASE_ID || "local-dev",
    environment:
      process.env.NEXT_PUBLIC_ACESO_ENVIRONMENT || process.env.NODE_ENV || "development",
  };
}

export function isSynthetic(): boolean {
  if (typeof window !== "undefined") {
    return Boolean(window.__ACESO_SYNTHETIC__);
  }
  return false;
}

/**
 * Events sent just before the page navigates away. A normal request can be
 * cancelled by the navigation; a beacon is handed to the browser and survives
 * it. In the 2026-10 eval runs a browser-sent checkout_completed sometimes
 * never reached PostHog, so a correct fix was recorded as not proven live.
 */
const SENT_BEFORE_NAVIGATION: ReadonlySet<FunnelEvent> = new Set(["checkout_completed"]);

export function captureOptions(event: FunnelEvent): {
  send_instantly: true;
  transport?: "sendBeacon";
} {
  return SENT_BEFORE_NAVIGATION.has(event)
    ? { send_instantly: true, transport: "sendBeacon" }
    : { send_instantly: true };
}

/** The canary cohort for the current page, or {} (no flag, or PostHog not started). */
function currentCohort(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    if (!(posthog as unknown as { __loaded?: boolean }).__loaded) return {};
    return cohortProperties(window.location.pathname, (flagKey) =>
      posthog.getFeatureFlag(flagKey, { send_event: false })
    );
  } catch {
    return {};
  }
}

/**
 * Dispatch an event to PostHog with synthetic tagging.
 */
export function trackEvent(event: FunnelEvent, properties: TelemetryPayload = {}): void {
  const syntheticFlag = isSynthetic() || Boolean(properties.synthetic);
  const buildContext = {
    deploymentId: process.env.NEXT_PUBLIC_ACESO_DEPLOYMENT_ID || "local-dev",
    release: process.env.NEXT_PUBLIC_ACESO_RELEASE_ID || "local-dev",
    environment:
      process.env.NEXT_PUBLIC_ACESO_ENVIRONMENT || process.env.NODE_ENV || "development",
  };
  const runId = typeof window !== "undefined" ? window.__ACESO_PREVIEW_CONTEXT__?.runId : undefined;
  const payload = {
    ...properties,
    synthetic: syntheticFlag,
    timestamp: new Date().toISOString(),
    ...(buildContext.deploymentId !== "local-dev" && {
      aceso_deployment_id: buildContext.deploymentId,
      aceso_release: buildContext.release,
      aceso_environment: buildContext.environment,
    }),
    ...(runId && { aceso_preview_run_id: runId }),
    // Canary group, put on the event itself as well as by PostHog's before_send hook, so
    // the copy in window.__ACESO_EVENTS__ shows it and checkout_completed (sent as a
    // beacon just before the page changes) is labelled from the page it was sent on.
    ...currentCohort(),
  };

  if (typeof window !== "undefined") {
    window.__ACESO_BUILD_CONTEXT__ = buildContext;
    if (!window.posthog && posthog) {
      window.posthog = posthog;
    }
    window.__ACESO_EVENTS__ = window.__ACESO_EVENTS__ || [];
    window.__ACESO_EVENTS__.push({ event, ...payload });

    if (process.env.NODE_ENV !== "production") {
      console.log(`[Telemetry][${syntheticFlag ? "SYNTHETIC" : "USER"}] ${event}`, payload);
    }

    try {
      if (posthog && typeof posthog.capture === "function") {
        posthog.capture(event, payload, captureOptions(event));
      }
    } catch (err) {
      console.warn("[Telemetry] Failed to capture event in PostHog:", err);
    }
  }
}
