import { gunzipSync } from "node:zlib";
import type { Page, Request } from "@playwright/test";

/**
 * A stand-in for PostHog, served by Playwright's request routing, so a journey can check what
 * the shop really sends without any request leaving the machine. The shop must be built with
 * NEXT_PUBLIC_POSTHOG_HOST set to FAKE_POSTHOG_HOST and any NEXT_PUBLIC_POSTHOG_KEY.
 */
export const FAKE_POSTHOG_HOST = process.env.ACESO_E2E_FAKE_POSTHOG_HOST || "";

export interface SentEvent {
  event: string;
  properties: Record<string, unknown>;
  transport: string;
}

function decode(request: Request): unknown[] {
  const url = new URL(request.url());
  const body = request.postDataBuffer();
  if (!body || body.length === 0) return [];
  let text: string;
  if (url.searchParams.get("compression") === "gzip-js" || (body[0] === 0x1f && body[1] === 0x8b)) {
    text = gunzipSync(body).toString("utf8");
  } else {
    text = body.toString("utf8");
    if (text.startsWith("data=")) {
      text = Buffer.from(decodeURIComponent(text.slice(5)), "base64").toString("utf8");
    }
  }
  const parsed = JSON.parse(text) as unknown;
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object" && Array.isArray((parsed as { batch?: unknown[] }).batch)) {
    return (parsed as { batch: unknown[] }).batch;
  }
  return [parsed];
}

/**
 * Routes the fake PostHog host: `/flags` answers with `flags` (a flag left out does not
 * exist), capture endpoints record events. Returns the list the events are recorded in.
 */
export async function fakePosthog(
  page: Page,
  flags: Record<string, boolean | string>
): Promise<SentEvent[]> {
  const sent: SentEvent[] = [];
  const host = FAKE_POSTHOG_HOST.replace(/\/$/, "");
  await page.route(`${host}/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (/^\/(flags|decide)\/?$/.test(path)) {
      const v2 = Object.fromEntries(
        Object.entries(flags).map(([key, value]) => [
          key,
          {
            key,
            enabled: value !== false,
            variant: typeof value === "string" ? value : null,
            reason: { code: "condition_match" },
            metadata: { id: 1, version: 1 },
          },
        ])
      );
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          flags: v2,
          featureFlags: flags,
          featureFlagPayloads: {},
          errorsWhileComputingFlags: false,
        }),
      });
    }
    if (request.method() === "POST" && /^\/(e|i\/v0\/e|batch|capture|track)\/?$/.test(path)) {
      for (const raw of decode(request)) {
        const item = raw as { event?: string; properties?: Record<string, unknown> };
        if (item?.event) {
          sent.push({
            event: item.event,
            properties: item.properties ?? {},
            transport: request.resourceType(),
          });
        }
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: '{"status":1}' });
    }
    // Remote config, lazily loaded extensions and anything else: an empty answer.
    if (path.endsWith(".js")) {
      return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  return sent;
}
