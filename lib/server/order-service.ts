/**
 * Order placement and lookup on top of the saved state. Prices, shipping and
 * promo discounts are worked out here from the catalogue, never taken from the
 * browser.
 */

import { productSize, productSizes, type ProductSize } from "../cart-items";
import {
  MAX_LINE_QUANTITY,
  MAX_ORDER_LINES,
  formatOrderNumber,
  type Order,
  type OrderLine,
  type PlaceOrderRequest,
} from "../orders";
import { priceOrder, roundBreakdown, roundMoney } from "../pricing";
import { getProductById } from "../products";
import { evaluatePromo, normalizePromoCode, type PromoResult } from "../promos";
import { isShippingMethod, quoteShipping, shippingOption } from "../shipping";
import type { ShopState, StateStore } from "./store";

export class OrderError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "OrderError";
  }
}

export interface Shopper {
  sessionId: string;
  username?: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function invalid(code: string, message: string): never {
  throw new OrderError(422, code, message);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Checks the shape of a POST /api/orders body. Throws OrderError(422) when it is wrong. */
export function parsePlaceOrderRequest(body: unknown): PlaceOrderRequest {
  if (typeof body !== "object" || body === null) invalid("invalid_body", "The request body must be a JSON object.");
  const { items, email, zip, shippingMethod, promoCode } = body as Record<string, unknown>;

  if (!Array.isArray(items) || items.length === 0) invalid("empty_order", "An order needs at least one item.");
  if (items.length > MAX_ORDER_LINES) invalid("too_many_lines", `An order can have at most ${MAX_ORDER_LINES} lines.`);
  const parsedItems = items.map((item, index) => {
    const { productId, quantity, size } = (item ?? {}) as Record<string, unknown>;
    if (typeof productId !== "string") invalid("invalid_item", `Item ${index + 1} has no productId.`);
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_LINE_QUANTITY) {
      invalid("invalid_quantity", `Item ${index + 1} must have a quantity from 1 to ${MAX_LINE_QUANTITY}.`);
    }
    if (size !== undefined && typeof size !== "string") invalid("invalid_size", `Item ${index + 1} has an invalid size.`);
    return { productId, quantity, ...(size !== undefined && { size }) };
  });

  if (typeof email !== "string" || !EMAIL_PATTERN.test(email.trim())) invalid("invalid_email", "Enter a valid email address.");
  if (typeof zip !== "string") invalid("invalid_zip", "Enter a 5-digit ZIP code.");
  if (!isShippingMethod(shippingMethod)) invalid("invalid_shipping_method", "Choose standard or express delivery.");
  if (promoCode !== undefined && promoCode !== null && typeof promoCode !== "string") {
    invalid("invalid_promo", "The promo code must be text.");
  }

  return {
    items: parsedItems,
    email,
    zip,
    shippingMethod,
    ...(typeof promoCode === "string" && promoCode.trim() !== "" && { promoCode }),
  };
}

function buildLines(items: PlaceOrderRequest["items"]): OrderLine[] {
  return items.map(({ productId, quantity, size }) => {
    const product = getProductById(productId);
    if (!product) invalid("unknown_product", `Product ${productId} does not exist.`);
    const options = productSizes(product);
    if (size !== undefined && !options.includes(size as ProductSize)) {
      invalid("invalid_size", `${product.name} does not come in size ${size}.`);
    }
    const selected = productSize(product, size as ProductSize | undefined);
    return {
      productId,
      name: product.name,
      unitPrice: product.price,
      quantity,
      ...(selected && { size: selected }),
      lineTotal: roundMoney(product.price * quantity),
    };
  });
}

export function promoUsage(state: ShopState, code: string, email: string) {
  const normalizedCode = normalizePromoCode(code);
  const normalizedEmail = normalizeEmail(email);
  const redemptions = state.promoRedemptions.filter((redemption) => redemption.code === normalizedCode);
  return {
    totalRedemptions: redemptions.length,
    customerRedemptions: redemptions.filter((redemption) => redemption.email === normalizedEmail).length,
  };
}

/** Whether a promo code would apply to an order of this subtotal for this email. Does not redeem it. */
export async function checkPromo(
  store: StateStore,
  input: { code: string; subtotal: number; email?: string },
  now: Date = new Date()
): Promise<PromoResult> {
  const state = await store.read();
  return evaluatePromo(input.code, {
    subtotal: input.subtotal,
    now,
    usage: promoUsage(state, input.code, input.email ?? ""),
  });
}

export async function placeOrder(
  store: StateStore,
  body: unknown,
  shopper: Shopper,
  now: Date = new Date()
): Promise<Order> {
  const request = parsePlaceOrderRequest(body);
  const lines = buildLines(request.items);
  const email = normalizeEmail(request.email);
  const quote = quoteShipping(request.zip);
  if (!quote) invalid("invalid_zip", "Enter a 5-digit ZIP code.");
  const option = shippingOption(quote, request.shippingMethod);
  const subtotal = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);

  return store.update((state) => {
    let discount = 0;
    let shippingCost = option.cost;
    let promoCode: string | undefined;
    if (request.promoCode) {
      const promo = evaluatePromo(request.promoCode, {
        subtotal,
        now,
        usage: promoUsage(state, request.promoCode, email),
      });
      if (!promo.valid) throw new OrderError(409, `promo_${promo.reason}`, promo.message);
      promoCode = promo.promo.code;
      discount = promo.discount;
      if (promo.freeExpress && option.method === "express") shippingCost = 0;
    }

    const order: Order = {
      id: formatOrderNumber(state.nextOrderNumber),
      createdAt: now.toISOString(),
      status: "processing",
      ...(shopper.username && { username: shopper.username }),
      sessionId: shopper.sessionId,
      email,
      shipping: { method: option.method, zone: quote.zone, zip: quote.zip, businessDays: option.businessDays },
      ...(promoCode && { promoCode }),
      lines,
      amounts: roundBreakdown(priceOrder({ subtotal, discount, shipping: shippingCost })),
    };

    state.nextOrderNumber += 1;
    state.orders.push(order);
    if (promoCode) {
      state.promoRedemptions.push({ code: promoCode, email, orderId: order.id, redeemedAt: order.createdAt });
    }
    return order;
  });
}

function belongsTo(order: Order, shopper: Shopper): boolean {
  if (shopper.username && order.username === shopper.username) return true;
  return order.sessionId === shopper.sessionId;
}

/** An order the shopper placed, from this browser or under their account. */
export async function findOrder(store: StateStore, id: string, shopper: Shopper): Promise<Order | undefined> {
  const state = await store.read();
  return state.orders.find((order) => order.id === id && belongsTo(order, shopper));
}

/** The signed-in account's orders, newest first. */
export async function listOrders(store: StateStore, username: string): Promise<Order[]> {
  const state = await store.read();
  return state.orders
    .filter((order) => order.username === username)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}
