import { describe, expect, it } from "vitest";
import { TAX_RATE, priceOrder, roundBreakdown, roundMoney } from "@/lib/pricing";
import { isShippingMethod, isValidZip, quoteShipping, shippingOption, zoneForZip } from "@/lib/shipping";

describe("priceOrder", () => {
  it("keeps the long-standing total: subtotal plus 8% tax, free shipping", () => {
    const price = priceOrder({ subtotal: 199.99 });
    expect(TAX_RATE).toBe(0.08);
    expect(price.total.toFixed(2)).toBe("215.99");
    expect(price.tax.toFixed(2)).toBe("16.00");
  });

  it("taxes the discounted goods but not the shipping", () => {
    const price = priceOrder({ subtotal: 200, discount: 20, shipping: 14.99 });
    expect(price.tax).toBeCloseTo(14.4, 10);
    expect(price.total).toBeCloseTo(180 + 14.4 + 14.99, 10);
  });

  it("never discounts below zero or adds money for a negative discount", () => {
    expect(priceOrder({ subtotal: 20, discount: 25 }).total).toBe(0);
    expect(priceOrder({ subtotal: 20, discount: -5 }).discount).toBe(0);
  });

  it("rounds every amount to cents", () => {
    expect(roundMoney(215.9892)).toBe(215.99);
    expect(roundBreakdown(priceOrder({ subtotal: 199.99 }))).toEqual({
      subtotal: 199.99,
      discount: 0,
      shipping: 0,
      preTaxTotal: 199.99,
      tax: 16,
      total: 215.99,
    });
  });
});

describe("shipping", () => {
  it("accepts only 5-digit ZIP codes", () => {
    expect(isValidZip("94107")).toBe(true);
    expect(isValidZip("9410")).toBe(false);
    expect(isValidZip("94107-1234")).toBe(false);
    expect(quoteShipping("abcde")).toBeNull();
  });

  it("puts Alaska, Hawaii and Puerto Rico in the remote zone", () => {
    expect(zoneForZip("94107")).toBe("contiguous");
    expect(zoneForZip("99501")).toBe("remote");
    expect(zoneForZip("96813")).toBe("remote");
    expect(zoneForZip("00901")).toBe("remote");
  });

  it("keeps standard delivery free in every zone and charges for express", () => {
    const contiguous = quoteShipping(" 94107 ")!;
    expect(contiguous.zip).toBe("94107");
    expect(shippingOption(contiguous, "standard")).toMatchObject({ cost: 0, businessDays: 5 });
    expect(shippingOption(contiguous, "express")).toMatchObject({ cost: 14.99, businessDays: 2 });

    const remote = quoteShipping("99501")!;
    expect(shippingOption(remote, "standard")).toMatchObject({ cost: 0, businessDays: 8 });
    expect(shippingOption(remote, "express")).toMatchObject({ cost: 29.99, businessDays: 3 });
  });

  it("recognises only the two shipping methods", () => {
    expect(isShippingMethod("standard")).toBe(true);
    expect(isShippingMethod("express")).toBe(true);
    expect(isShippingMethod("overnight")).toBe(false);
    expect(isShippingMethod(undefined)).toBe(false);
  });
});
