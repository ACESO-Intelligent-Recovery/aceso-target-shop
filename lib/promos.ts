/**
 * Promo codes and the rules that decide whether one applies to an order.
 * Usage counts come from the saved state (lib/server/store.ts); this module only
 * evaluates them, so the checkout preview and the order API give the same answer.
 */

export type PromoKind = "percent" | "fixed" | "free_express" | "buy_get";

export interface Promo {
  code: string;
  kind: PromoKind;
  /** Percent off for "percent", dollars off for "fixed", units to buy for "buy_get"; unused for "free_express". */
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
  /** Customer conditions by name (see CONDITIONS), each with its threshold. */
  conditions?: Record<string, string | number>;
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
  { code: "LOYAL15", kind: "percent", amount: 15, description: "15% off once you have spent $100 with us", conditions: { purchased: 100 } },
  { code: "4FOR3", kind: "buy_get", amount: 3, description: "Buy 3 items, get a 4th free" },
];

export interface PromoUsage {
  /** Redemptions of this code by anyone. */
  totalRedemptions: number;
  /** Redemptions of this code by the email on the order. */
  customerRedemptions: number;
}

export type PromoLine = { unitPrice: number; quantity: number; lineTotal: number };

export interface PromoContext {
  subtotal: number;
  now: Date;
  usage: PromoUsage;
  lines?: PromoLine[];
  /** What the signed-in customer has spent on earlier orders. */
  purchased?: number;
}

const CONDITIONS: Record<string, (threshold: string | number, context: PromoContext) => boolean> = {
  purchased: (threshold, { purchased = 0 }) => purchased >= Number((threshold as string).trim()),
};

export type PromoRejection =
  | "unknown_code"
  | "not_started"
  | "expired"
  | "below_minimum"
  | "fully_redeemed"
  | "already_used"
  | "not_eligible";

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

export function evaluatePromo(rawCode: string, context: PromoContext): PromoResult {
  const { subtotal, now, usage } = context;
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
  for (const [name, threshold] of Object.entries(promo.conditions ?? {})) {
    let met = false;
    try {
      met = CONDITIONS[name]?.(threshold, context) ?? false;
    } catch {
      met = false; // a condition that cannot be checked does not apply
    }
    if (!met) return reject(code, "not_eligible", "That promo code is not valid for your account.");
  }

  return { valid: true, promo, discount: promoDiscount(promo, subtotal, context.lines), freeExpress: promo.kind === "free_express" };
}

export function promoDiscount(promo: Promo, subtotal: number, lines: PromoLine[] = []): number {
  switch (promo.kind) {
    case "percent":
      return (subtotal * promo.amount) / 100;
    case "fixed":
      return Math.min(promo.amount, subtotal);
    case "free_express":
      return 0;
    case "buy_get": {
      const units = [...lines]
        .sort((a, b) => b.unitPrice - a.unitPrice)
        .flatMap((line) => Array<number>(line.quantity).fill(line.unitPrice));
      return units[promo.amount] ?? 0;
    }
  }
}
