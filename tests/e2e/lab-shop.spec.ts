import { test, expect } from "./fixtures";

// Journeys through the saved-state layer, the proxy and the promo, shipping and
// orders APIs. Tagged @checkout so the checkout proof runs them too.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__ACESO_SYNTHETIC__ = true;
  });
});

async function startCheckout(page: import("@playwright/test").Page, productId: string) {
  await page.goto(`/product/${productId}`);
  await expect.poll(() => page.evaluate(() => window.__ACESO_EVENTS__?.some((event) => event.event === "product_viewed")), { timeout: 30000 }).toBe(true);
  await page.getByRole("button", { name: "Buy Now", exact: true }).click();
  await expect(page).toHaveURL(/\/checkout$/, { timeout: 45000 });
  // checkout_started is sent when the checkout page mounts with the cart, so the page has hydrated.
  await expect.poll(() => page.evaluate(() => window.__ACESO_EVENTS__?.some((event) => event.event === "checkout_started")), { timeout: 30000 }).toBe(true);
}

test("promo code and express delivery are priced the same on the page and in the order @checkout", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));

  await startCheckout(page, "prod-01");
  await expect(page.getByRole("button", { name: /Place Order \(\$215\.99\)/ })).toBeVisible();
  // The detector divides checkout_completed by checkout_started, so changing delivery or
  // the promo code must not send another checkout_started.
  const startedCount = () => page.evaluate(() => (window.__ACESO_EVENTS__ || []).filter((event) => event.event === "checkout_started").length);
  const startsBefore = await startedCount();

  // Express: $199.99 + $14.99 + $16.00 tax = $230.98
  await page.getByRole("radio", { name: /Express delivery/ }).check();
  await expect(page.getByRole("button", { name: /Place Order \(\$230\.98\)/ })).toBeVisible();

  // An expired code is refused and changes nothing.
  const promo = page.getByLabel("Promo code");
  await promo.fill("summer20");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("That promo code has expired.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Place Order \(\$230\.98\)/ })).toBeVisible();

  // SAVE25: ($199.99 - $25.00) + $14.99 + $14.00 tax = $203.98
  await promo.fill("save25");
  await promo.press("Enter");
  await expect(page.getByText(/SAVE25 applied/)).toBeVisible();
  await expect(page.getByText("-$25.00")).toBeVisible();
  await expect(page.getByRole("button", { name: /Place Order \(\$203\.98\)/ })).toBeVisible();
  await expect(page).toHaveURL(/\/checkout$/);

  expect(await startedCount()).toBe(startsBefore);

  await page.getByRole("button", { name: /Place Order/ }).click();
  await expect(page).toHaveURL(/\/order-success\?orderId=ORD-\d{6}&total=203\.98$/, { timeout: 60000 });
  await expect(page.getByRole("heading", { name: "Order Confirmed!" })).toBeVisible();
  await expect(page.getByText("$203.98", { exact: true })).toBeVisible();

  const completed = await page.evaluate(() => window.__ACESO_EVENTS__?.find((event) => event.event === "checkout_completed"));
  expect(completed).toMatchObject({ total: 203.98, promoCode: "SAVE25", discount: 25, shippingMethod: "express" });
  expect(pageErrors).toHaveLength(0);
});

test("order history asks for sign-in and is linked from the order confirmation @checkout", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));

  await page.goto("/orders");
  await expect(page).toHaveURL(/\/login\?next=%2Forders$/);
  // Retry the click until the redirect: a click before hydration is lost (see auth.spec.ts).
  await expect(async () => {
    if (new URL(page.url()).pathname === "/login") {
      await page.getByRole("button", { name: /Sign In as synthetic-01/i }).click({ timeout: 5000 });
    }
    await expect(page).toHaveURL(/\/orders$/, { timeout: 5000 });
  }).toPass({ timeout: 30000 });
  await expect(page.getByRole("heading", { name: "Your Orders" })).toBeVisible();

  await startCheckout(page, "prod-10");
  await page.getByRole("button", { name: /Place Order \(\$30\.24\)/ }).click();
  await expect(page).toHaveURL(/\/order-success/, { timeout: 60000 });
  const orderId = new URL(page.url()).searchParams.get("orderId");
  expect(orderId).toMatch(/^ORD-\d{6}$/);

  // The order list itself is not checked here: orders are kept in memory per server
  // instance, and on a Vercel preview this request can reach another instance than the
  // one that took the order. tests/unit/api-routes.test.ts checks that a placed order
  // is listed for its account.
  await page.getByRole("link", { name: "Order History" }).click();
  await expect(page).toHaveURL(/\/orders$/, { timeout: 45000 });
  await expect(page.getByRole("heading", { name: "Your Orders" })).toBeVisible();
  expect(pageErrors).toHaveLength(0);
});
