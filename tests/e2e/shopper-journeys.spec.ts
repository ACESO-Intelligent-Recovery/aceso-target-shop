import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

// Journeys through the server cart, sizes stocked one by one, bulk prices, promo
// conditions, language prefixes, tracking links and new listings. Each one checks
// what a shopper does and sees.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__ACESO_SYNTHETIC__ = true;
  });
});

const eventSeen = (page: Page, name: string) =>
  expect.poll(() => page.evaluate((event) => window.__ACESO_EVENTS__?.some((seen) => seen.event === event), name), { timeout: 30000 }).toBe(true);

async function openProduct(page: Page, path: string) {
  await page.goto(path);
  await eventSeen(page, "product_viewed");
}

/** Sets the product page's quantity counter, which starts at 1. */
async function chooseQuantity(page: Page, quantity: number) {
  for (let count = 1; count < quantity; count += 1) await page.getByRole("button", { name: "+", exact: true }).click();
  await expect(page.getByText(String(quantity), { exact: true }).first()).toBeVisible();
}

/** Adds to the cart and waits for the shop's answer. Returns the answer. */
async function addToCart(page: Page) {
  const answer = page.waitForResponse((response) => /\/api\/carts\/[^/]+$/.test(response.url()) && response.request().method() === "POST");
  await page.getByRole("button", { name: "Add to Cart", exact: true }).click();
  return (await (await answer).json()) as { cart: { id: string; lines: Array<{ id: string; productId: string }> } };
}

async function startCheckout(page: Page, path: string) {
  await openProduct(page, path);
  await page.getByRole("button", { name: "Buy Now", exact: true }).click();
  await expect(page).toHaveURL(/\/checkout$/, { timeout: 45000 });
  await eventSeen(page, "checkout_started");
}

async function openCart(page: Page) {
  await page.getByRole("link", { name: /Cart/ }).click();
  await expect(page.getByTestId("cart-line").first()).toBeVisible();
}

/** Places the order on the checkout page and returns its number. */
async function placeOrder(page: Page): Promise<string> {
  await page.getByRole("button", { name: /Place Order/ }).click();
  await expect(page).toHaveURL(/\/order-success\?orderId=ORD-\d{6}/, { timeout: 60000 });
  return new URL(page.url()).searchParams.get("orderId")!;
}

async function applyPromo(page: Page, code: string) {
  await page.getByLabel("Promo code").fill(code);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
}

async function signIn(page: Page) {
  await page.goto("/login");
  await expect(async () => {
    if (new URL(page.url()).pathname === "/login") {
      await page.getByRole("button", { name: /Sign In as synthetic-01/i }).click({ timeout: 5000 });
    }
    await expect(page).toHaveURL("/", { timeout: 5000 });
  }).toPass({ timeout: 30000 });
}

const summaryRow = (page: Page, label: string) => page.getByText(label, { exact: true }).locator("..");

test("hoodie size menu lists the sizes the shop can send @features", async ({ page }) => {
  await openProduct(page, "/product/prod-06");
  await expect(page.getByLabel("Size:", { exact: true }).locator("option")).toHaveText(["S", "M", "XL"]);
});

test("a shopper cannot order more of a size than the shop has @checkout", async ({ page }) => {
  await openProduct(page, "/product/prod-06");
  await page.getByLabel("Size:", { exact: true }).selectOption("XL");
  await chooseQuantity(page, 3);
  await addToCart(page);
  await openCart(page);
  await page.getByRole("button", { name: "Proceed to Checkout" }).click();
  await expect(page).toHaveURL(/\/checkout$/);
  await eventSeen(page, "checkout_started");
  await page.getByRole("button", { name: /Place Order/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Only 2 of Heavyweight Cotton Minimalist Hoodie in size XL left in stock." })).toBeVisible();
  await expect(page).toHaveURL(/\/checkout$/);
});

test("buying three jackets gets the bulk price in the cart @checkout", async ({ page }) => {
  await openProduct(page, "/product/prod-09");
  await expect(page.getByText("Buy 3 or more: $79.00 each")).toBeVisible();
  await chooseQuantity(page, 3);
  await addToCart(page);
  await openCart(page);
  await expect(page.getByText("$79.00 each")).toBeVisible();
  await expect(summaryRow(page, "Subtotal")).toContainText("$237.00");
});

test("changing one jacket size's quantity reprices every jacket line @checkout", async ({ page }) => {
  await openProduct(page, "/product/prod-09");
  await page.getByLabel("Size:", { exact: true }).selectOption("L");
  await addToCart(page);
  await page.getByLabel("Size:", { exact: true }).selectOption("M");
  await addToCart(page);
  await openCart(page);
  const large = page.getByTestId("cart-line").filter({ hasText: "Size: L" });
  const medium = page.getByTestId("cart-line").filter({ hasText: "Size: M" });
  await expect(large).toContainText("$95.00 each");
  await medium.getByRole("button", { name: "+", exact: true }).click();
  await expect(summaryRow(page, "Subtotal")).toContainText("$237.00");
  await expect(medium).toContainText("$79.00 each");
  await expect(large).toContainText("$79.00 each");
});

test("the cart says why it will not take more of an item @checkout", async ({ page }) => {
  await openProduct(page, "/product/prod-03");
  await chooseQuantity(page, 10);
  await addToCart(page);
  await openCart(page);
  await expect(page.getByText("10 items in your order", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "+", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "You can buy at most 10 of one item." })).toBeVisible();
  await expect(page.getByText("10 items in your order", { exact: true })).toBeVisible();
});

test("a chosen size shows in the cart while the shop is still answering @checkout", async ({ page }) => {
  await openProduct(page, "/product/prod-07");
  await page.route(/\/api\/carts\/[^/]+$/, async (route) => {
    if (route.request().method() === "POST") await new Promise((resolve) => setTimeout(resolve, 5000));
    await route.continue();
  });
  await page.getByLabel("Size:", { exact: true }).selectOption("L");
  await page.getByRole("button", { name: "Add to Cart", exact: true }).click();
  await page.getByRole("link", { name: /Cart/ }).click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
  await expect(page.getByText("Size: L", { exact: true })).toBeVisible({ timeout: 3000 });
});

test("another cart's requests leave a shopper's cart alone @checkout", async ({ page, browser }, testInfo) => {
  const other = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  const otherPage = await other.newPage();
  await openProduct(otherPage, "/product/prod-02");
  const otherLine = (await addToCart(otherPage)).cart.lines[0].id;

  await openProduct(page, "/product/prod-03");
  const ownCart = (await addToCart(page)).cart.id;
  const removal = await page.request.delete(`/api/carts/${ownCart}/lines/${otherLine}`);
  expect(removal.status()).toBe(404);

  // The other shopper adds a second keyboard and still has both.
  await addToCart(otherPage);
  await otherPage.getByRole("link", { name: /Cart/ }).click();
  await expect(otherPage.getByText("2 items in your order", { exact: true })).toBeVisible();
  await other.close();
});

test("subtotal before delivery and tax leaves express delivery out @checkout", async ({ page }) => {
  await startCheckout(page, "/product/prod-01");
  await page.getByRole("radio", { name: /Express delivery/ }).check();
  await expect(page.getByRole("button", { name: /Place Order \(\$230\.98\)/ })).toBeVisible();
  await expect(summaryRow(page, "Subtotal (excl. delivery and tax)")).toContainText("$199.99");
  await expect(summaryRow(page, "Total before tax")).toContainText("$214.98");
});

test("4FOR3 takes the cheapest of four items off @checkout", async ({ page }) => {
  await openProduct(page, "/product/prod-03");
  await chooseQuantity(page, 3);
  await addToCart(page);
  await startCheckout(page, "/product/prod-01");
  await applyPromo(page, "4for3");
  await expect(page.getByText(/4FOR3 applied/)).toBeVisible();
  await expect(page.getByText("-$69.99", { exact: true })).toBeVisible();
});

test("a returning customer's loyalty code applies after an earlier order @checkout", async ({ page }) => {
  await signIn(page);
  await startCheckout(page, "/product/prod-01");
  await placeOrder(page);
  await startCheckout(page, "/product/prod-04");
  await applyPromo(page, "loyal15");
  await expect(page.getByText(/LOYAL15 applied/)).toBeVisible();
});

test("a shopper browsing in French pays the total shown at checkout @checkout", async ({ page }) => {
  await startCheckout(page, "/fr/product/prod-01");
  await expect(page.getByRole("button", { name: /Place Order \(\$215\.99\)/ })).toBeVisible();
  await placeOrder(page);
  await expect(page).toHaveURL(/total=215\.99$/);
  await expect(page.getByText("$215.99", { exact: true })).toBeVisible();
});

test("an order's tracking link opens with or without a language prefix @features", async ({ page }) => {
  await startCheckout(page, "/product/prod-02");
  const orderId = await placeOrder(page);
  for (const path of [`/track/${orderId}`, `/fr/track/${orderId}`, `/de/track/${orderId}`]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: `Order ${orderId}` })).toBeVisible();
    await expect(page.getByText(/Status: processing/)).toBeVisible();
  }
});

test("a newly listed product shows on the new arrivals page @features", async ({ page }) => {
  await page.goto("/new");
  await expect(page.getByRole("heading", { name: "New arrivals" })).toBeVisible();
  const name = `Trail Lantern ${Date.now()}`;
  const listing = await page.request.post("/api/new-arrivals", { data: { name, price: 36 } });
  expect(listing.status()).toBe(201);
  await page.goto("/new");
  await expect(page.getByText(name, { exact: true })).toBeVisible();
});
