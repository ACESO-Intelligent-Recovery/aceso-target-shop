import { test, expect } from "./fixtures";
import { FAKE_POSTHOG_HOST, fakePosthog, type SentEvent } from "./fake-posthog";

// The canary cohort label, checked on what the shop sends to PostHog. PostHog is faked by
// request routing (fake-posthog.ts), so nothing leaves the machine. These journeys need a shop
// built with NEXT_PUBLIC_POSTHOG_HOST=$ACESO_E2E_FAKE_POSTHOG_HOST and a dummy
// NEXT_PUBLIC_POSTHOG_KEY; without that (CI sets no PostHog env) they are skipped.
test.skip(!FAKE_POSTHOG_HOST, "set ACESO_E2E_FAKE_POSTHOG_HOST and build the shop against it");

const CHECKOUT_FLAG = "aceso-canary-checkout";

async function checkoutJourney(page: import("@playwright/test").Page, distinctID: string, flagValue?: boolean) {
  await page.addInitScript(
    ({ id, flag, value }) => {
      window.__ACESO_SYNTHETIC__ = true;
      window.__ACESO_EVENTS__ = [];
      window.__ACESO_POSTHOG_BOOTSTRAP__ = {
        distinctID: id,
        ...(value === undefined ? {} : { featureFlags: { [flag]: value } }),
      };
    },
    { id: distinctID, flag: CHECKOUT_FLAG, value: flagValue }
  );
  await page.goto("/product/prod-01");
  await expect
    .poll(() => page.evaluate(() => window.__ACESO_EVENTS__?.some((e) => e.event === "product_viewed")), {
      timeout: 30000,
    })
    .toBe(true);
  await page.getByRole("button", { name: /Add to Cart/i }).click();
  await expect(page.getByText(/Added \d+ ×/)).toBeVisible();
  await page.goto("/cart");
  await expect(page.getByText("Wireless Noise-Canceling Headphones")).toBeVisible();
  await page.goto("/checkout");
  await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
  await page.getByRole("button", { name: /Place Order/i }).click();
  await expect(page).toHaveURL(/\/order-success/, { timeout: 45000 });
}

const named = (sent: SentEvent[], event: string) => sent.filter((e) => e.event === event);

for (const [flagValue, cohort] of [
  [true, "canary"],
  [false, "control"],
] as const) {
  test(`checkout events carry aceso_cohort=${cohort} for a ${cohort} shopper @checkout`, async ({ page }) => {
    const sent = await fakePosthog(page, { [CHECKOUT_FLAG]: flagValue });
    const id = `synthetic-0000${flagValue ? 1 : 2}`;
    await checkoutJourney(page, id, flagValue);

    // checkout_completed is sent as a beacon just before the page changes (BF-06): it must
    // arrive, once, labelled from /checkout although the next page has no flag.
    await expect.poll(() => named(sent, "checkout_completed").length, { timeout: 15000 }).toBe(1);
    const started = named(sent, "checkout_started");
    expect(started.length).toBeGreaterThanOrEqual(1);
    for (const event of [...started, ...named(sent, "checkout_completed")]) {
      expect(event.properties).toMatchObject({
        aceso_cohort: cohort,
        aceso_cohort_flag: CHECKOUT_FLAG,
        synthetic: true,
        distinct_id: id,
      });
    }
    // Every event sent from /checkout is labelled (page views and autocapture included),
    // and none sent from a route without a flag is.
    for (const event of sent) {
      const url = String(event.properties.$current_url ?? "");
      if (/\/checkout(\?|$)/.test(url)) {
        expect(event.properties.aceso_cohort, `${event.event} on ${url}`).toBe(cohort);
      } else if (/\/(cart|product\/)/.test(url) && event.event !== "checkout_completed") {
        expect(event.properties.aceso_cohort, `${event.event} on ${url}`).toBeUndefined();
      }
    }
    await test.info().attach("sent-events.json", {
      body: JSON.stringify(
        sent.map((e) => ({
          event: e.event,
          transport: e.transport,
          url: e.properties.$current_url,
          aceso_cohort: e.properties.aceso_cohort,
        })),
        null,
        2
      ),
      contentType: "application/json",
    });
    // The same synthetic identity throughout the journey.
    expect(new Set(sent.map((e) => e.properties.distinct_id))).toEqual(new Set([id]));
  });
}

test("no flag, no label: events are sent as before @checkout", async ({ page }) => {
  const sent = await fakePosthog(page, {});
  await checkoutJourney(page, "synthetic-00003");
  await expect.poll(() => named(sent, "checkout_completed").length, { timeout: 15000 }).toBe(1);
  expect(sent.length).toBeGreaterThan(0);
  for (const event of sent) {
    expect(event.properties.aceso_cohort, event.event).toBeUndefined();
    expect(event.properties.aceso_cohort_flag, event.event).toBeUndefined();
  }
});
