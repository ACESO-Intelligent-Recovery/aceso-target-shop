import { test, expect } from "./fixtures";

// The fixture hands ACESO_FIX_FLAGS to the page, where lib/flags.ts isFixEnabled() reads it.
// Run with and without the variable: set, the page gets exactly its value; unset, nothing.
test("fixture passes ACESO_FIX_FLAGS to the page only when it is set @home", async ({ page }) => {
  await page.addInitScript(() => {
    window.__ACESO_SYNTHETIC__ = true;
  });
  await page.goto("/");
  const seen = await page.evaluate(() => window.__ACESO_FIX_FLAGS__ ?? null);
  const expected = process.env.ACESO_FIX_FLAGS || null;
  expect(seen).toBe(expected);
});
