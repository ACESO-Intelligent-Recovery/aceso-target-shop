/**
 * Promo codes and the rules that decide whether one applies to an order.
 * Usage counts come from the saved state (lib/server/store.ts); this module only
 * evaluates them, so the checkout preview and the order API give the same answer.
 */

export type PromoKind = "percent" | "fixed" | "free_express";

export interface Promo {
  code: string;
  kind: PromoKind;
  /** Percent off for "percent", dollars off for "fixed"; unused for "free_express". */
  amount: number;
  description: string;
  minSubtotal?: number;
  /** Inclusive ISO date-times; a promo outside its window is rejected. */
  startsAt?: string;
  endsAt?: string;
  /** Total redemptions across all shoppers. */
  maxRedemptions?: number;
  /** Each email address may use the code once. */
  oncePerCustomer?: boolean;
}

export const PROMOS: readonly Promo[] = [
  {
    code: "WELCOME10",
    kind: "percent",
    amount: 10,
    description: "10% off your first order",
    oncePerCustomer: true,
  },
  {
    code: "SAVE25",
    kind: "fixed",
    amount: 25,
    description: "$25 off orders of $150 or more",
    minSubtotal: 150,
    maxRedemptions: 500,
  },
  {
    code: "SHIPFREE",
    kind: "free_express",
    amount: 0,
    description: "Free express delivery",
    minSubtotal: 75,
  },
  {
    code: "SUMMER20",
    kind: "percent",
    amount: 20,
    description: "20% off (summer sale)",
    startsAt: "2026-06-01T00:00:00Z",
    endsAt: "2026-08-31T23:59:59Z",
  },
];

export interface PromoUsage {
  /** Redemptions of this code by anyone. */
  totalRedemptions: number;
  /** Redemptions of this code by the email on the order. */
  customerRedemptions: number;
}

export interface PromoContext {
  subtotal: number;
  now: Date;
  usage: PromoUsage;
}

export type PromoRejection =
  | "unknown_code"
  | "not_started"
  | "expired"
  | "below_minimum"
  | "fully_redeemed"
  | "already_used";

export type PromoResult =
  | { valid: true; promo: Promo; discount: number; freeExpress: boolean }
  | { valid: false; code: string; reason: PromoRejection; message: string };

export function normalizePromoCode(code: string): string {
  return code.trim().toUpperCase();
}

export function findPromo(code: string): Promo | undefined {
  const normalized = normalizePromoCode(code);
  return PROMOS.find((promo) => promo.code === normalized);
}

function reject(code: string, reason: PromoRejection, message: string): PromoResult {
  return { valid: false, code, reason, message };
}

export function evaluatePromo(rawCode: string, { subtotal, now, usage }: PromoContext): PromoResult {
  const code = normalizePromoCode(rawCode);
  const promo = findPromo(code);
  if (!promo) return reject(code, "unknown_code", "That promo code does not exist.");

  if (promo.startsAt && now < new Date(promo.startsAt)) {
    return reject(code, "not_started", "That promo code is not active yet.");
  }
  if (promo.endsAt && now > new Date(promo.endsAt)) {
    return reject(code, "expired", "That promo code has expired.");
  }
  if (promo.minSubtotal !== undefined && subtotal < promo.minSubtotal) {
    return reject(
      code,
      "below_minimum",
      `Spend at least $${promo.minSubtotal.toFixed(2)} to use this code.`
    );
  }
  if (promo.maxRedemptions !== undefined && usage.totalRedemptions >= promo.maxRedemptions) {
    return reject(code, "fully_redeemed", "That promo code has been fully redeemed.");
  }
  if (promo.oncePerCustomer && usage.customerRedemptions > 0) {
    return reject(code, "already_used", "You have already used this promo code.");
  }

  return { valid: true, promo, discount: promoDiscount(promo, subtotal), freeExpress: promo.kind === "free_express" };
}

export function promoDiscount(promo: Promo, subtotal: number): number {
  switch (promo.kind) {
    case "percent":
      return (subtotal * promo.amount) / 100;
    case "fixed":
      return Math.min(promo.amount, subtotal);
    case "free_express":
      return 0;
  }
}
