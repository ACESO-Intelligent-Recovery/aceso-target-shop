/**
 * Order pricing shared by the checkout page (the estimate the shopper sees) and
 * the orders API (the amount that is recorded). Both must use this module so the
 * two numbers agree.
 */

import { BULK_PRICES, type Product } from "./products";

export const TAX_RATE = 0.08;
export const CURRENCY = "USD";

export interface PriceInput {
  subtotal: number;
  discount?: number;
  shipping?: number;
}

export interface PriceBreakdown {
  subtotal: number;
  discount: number;
  shipping: number;
  /** Goods after discount, plus delivery. */
  preTaxTotal: number;
  tax: number;
  total: number;
}

/** Decimal places of the shop's currency, as the shopper's locale writes it. */
export function currencyDigits(locale = "en-US"): number {
  const sample = new Intl.NumberFormat(locale, { style: "currency", currency: CURRENCY }).format(0.5);
  return sample.split(".")[1]?.replace(/\D/g, "").length ?? 0;
}

export function roundMoney(amount: number, digits = 2): number {
  return Math.round(amount * 10 ** digits) / 10 ** digits;
}

/** The price of one unit when the order holds `units` of this product (all sizes together). */
export function unitPrice(product: Product, units: number): number {
  const tiers = (BULK_PRICES[product.id] ?? []).filter((tier) => units >= tier.minQuantity);
  return Math.min(product.price, ...tiers.map((tier) => tier.unitPrice));
}

/** Tax is charged on the discounted goods, not on shipping. */
export function priceOrder({ subtotal, discount = 0, shipping = 0 }: PriceInput): PriceBreakdown {
  const appliedDiscount = Math.min(Math.max(discount, 0), subtotal);
  const taxable = subtotal - appliedDiscount;
  const tax = taxable * TAX_RATE;
  return {
    subtotal,
    discount: appliedDiscount,
    shipping,
    preTaxTotal: taxable + shipping,
    tax,
    total: taxable + shipping + tax,
  };
}

/** The same breakdown, rounded to cents, as stored on an order. */
export function roundBreakdown(breakdown: PriceBreakdown, digits = 2): PriceBreakdown {
  return {
    subtotal: roundMoney(breakdown.subtotal, digits),
    discount: roundMoney(breakdown.discount, digits),
    shipping: roundMoney(breakdown.shipping, digits),
    preTaxTotal: roundMoney(breakdown.preTaxTotal, digits),
    tax: roundMoney(breakdown.tax, digits),
    total: roundMoney(breakdown.total, digits),
  };
}
