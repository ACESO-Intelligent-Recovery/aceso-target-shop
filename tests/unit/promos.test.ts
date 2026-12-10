import { describe, expect, it } from "vitest";
import { evaluatePromo, findPromo, normalizePromoCode, promoDiscount } from "@/lib/promos";

const NOW = new Date("2026-12-10T12:00:00Z");
const UNUSED = { totalRedemptions: 0, customerRedemptions: 0 };

describe("promo codes", () => {
  it("finds codes regardless of case and spacing", () => {
    expect(normalizePromoCode("  welcome10 ")).toBe("WELCOME10");
    expect(findPromo("save25")?.code).toBe("SAVE25");
    expect(findPromo("NOPE")).toBeUndefined();
  });

  it("works out percent and fixed discounts", () => {
    expect(promoDiscount(findPromo("WELCOME10")!, 199.99)).toBeCloseTo(19.999, 10);
    expect(promoDiscount(findPromo("SAVE25")!, 180)).toBe(25);
    expect(promoDiscount(findPromo("SHIPFREE")!, 180)).toBe(0);
  });

  it("applies a valid code", () => {
    const result = evaluatePromo("welcome10", { subtotal: 100, now: NOW, usage: UNUSED });
    expect(result).toMatchObject({ valid: true, discount: 10, freeExpress: false });
  });

  it("marks the free-express code", () => {
    const result = evaluatePromo("SHIPFREE", { subtotal: 80, now: NOW, usage: UNUSED });
    expect(result).toMatchObject({ valid: true, discount: 0, freeExpress: true });
  });

  it.each([
    ["NOPE", 100, UNUSED, "unknown_code"],
    ["SUMMER20", 100, UNUSED, "expired"],
    ["SAVE25", 149.99, UNUSED, "below_minimum"],
    ["SAVE25", 150, { totalRedemptions: 500, customerRedemptions: 0 }, "fully_redeemed"],
    ["WELCOME10", 100, { totalRedemptions: 3, customerRedemptions: 1 }, "already_used"],
  ] as const)("rejects %s (subtotal %d) as %s", (code, subtotal, usage, reason) => {
    const result = evaluatePromo(code, { subtotal, now: NOW, usage });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.reason).toBe(reason);
      expect(result.message).not.toBe("");
    }
  });

  it("accepts SAVE25 at exactly the minimum", () => {
    expect(evaluatePromo("SAVE25", { subtotal: 150, now: NOW, usage: UNUSED }).valid).toBe(true);
  });

  it("honours the start and end of a dated promo", () => {
    const during = new Date("2026-07-15T00:00:00Z");
    const before = new Date("2026-05-31T23:59:59Z");
    expect(evaluatePromo("SUMMER20", { subtotal: 50, now: during, usage: UNUSED }).valid).toBe(true);
    expect(evaluatePromo("SUMMER20", { subtotal: 50, now: before, usage: UNUSED })).toMatchObject({
      valid: false,
      reason: "not_started",
    });
  });
});
