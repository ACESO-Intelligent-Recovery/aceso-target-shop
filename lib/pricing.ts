/**
 * Order pricing shared by the checkout page (the estimate the shopper sees) and
 * the orders API (the amount that is recorded). Both must use this module so the
 * two numbers agree.
 */

export const TAX_RATE = 0.08;

export interface PriceInput {
  subtotal: number;
  discount?: number;
  shipping?: number;
}

export interface PriceBreakdown {
  subtotal: number;
  discount: number;
  shipping: number;
  tax: number;
  total: number;
}

export function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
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
    tax,
    total: taxable + shipping + tax,
  };
}

/** The same breakdown, rounded to cents, as stored on an order. */
export function roundBreakdown(breakdown: PriceBreakdown): PriceBreakdown {
  return {
    subtotal: roundMoney(breakdown.subtotal),
    discount: roundMoney(breakdown.discount),
    shipping: roundMoney(breakdown.shipping),
    tax: roundMoney(breakdown.tax),
    total: roundMoney(breakdown.total),
  };
}
