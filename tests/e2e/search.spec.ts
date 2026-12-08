import { test, expect } from "./fixtures";

test.beforeEach(async ({ page }) => {
  // Inject synthetic flag before scripts load (Blueprint line 883)
  await page.addInitScript(() => {
    window.__ACESO_SYNTHETIC__ = true;
  });
});

test("synthetic user searches for products and filters category @search", async ({ page }) => {
  await page.goto("/search");
  await expect(page).toHaveTitle(/Aceso Target Shop/);

  const main = page.locator("main");

  // Verify catalogue loads products
  const productCards = main.locator("a[href^='/product/']");
  await expect(productCards.first()).toBeVisible();
  // The cart provider writes aceso_cart only after its load effect ran: React has hydrated (DL-74).
  await expect.poll(() => page.evaluate(() => localStorage.getItem("aceso_cart")), { timeout: 30000 }).not.toBeNull();

  // Search for "headphones"
  const searchInput = main.locator("input[placeholder*='Filter by keyword']");
  await searchInput.fill("headphones");
  await searchInput.press("Enter");
  // Enter starts a client-side navigation that fetches from the server: allow it 45 s, as
  // every other navigation wait does (DL-74, DL-75).
  await expect(page).toHaveURL(/[?&]q=headphones/, { timeout: 45000 });

  // Verify filtered results (both positive and negative assertions)
  await expect(main.locator("h1")).toContainText(/headphones/i);
  await expect(main.getByText("Wireless Noise-Canceling Headphones")).toBeVisible();
  await expect(main.getByText("Ultra-Slim Ergonomic Mechanical Keyboard")).not.toBeVisible();

  // Search for regex special characters (RE-02 defense: unescaped regex must not crash page)
  await searchInput.fill("[test");
  await searchInput.press("Enter");
  await expect(page).toHaveURL(/[?&]q=%5Btest/, { timeout: 45000 });
  await expect(main.locator("h1")).toContainText(/\[test/);
  await expect(main.getByText("No matching products found")).toBeVisible();
  await expect(main.getByText("Wireless Noise-Canceling Headphones")).not.toBeVisible();
});

