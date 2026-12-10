/**
 * Order shapes shared by the orders API and the pages that show orders.
 */

import type { ProductSize } from "./cart-items";
import type { PriceBreakdown } from "./pricing";
import type { ShippingMethod, ShippingZone } from "./shipping";

export interface OrderLine {
  productId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  size?: ProductSize;
  lineTotal: number;
}

export type OrderStatus = "processing" | "shipped" | "delivered";

export interface Order {
  id: string;
  createdAt: string;
  status: OrderStatus;
  /** The signed-in account that placed the order, if any. */
  username?: string;
  /** The browser session (lab_sid cookie) that placed the order. */
  sessionId: string;
  email: string;
  shipping: {
    method: ShippingMethod;
    zone: ShippingZone;
    zip: string;
    businessDays: number;
  };
  promoCode?: string;
  lines: OrderLine[];
  amounts: PriceBreakdown;
}

/** What the checkout page sends to POST /api/orders. Prices are never sent. */
export interface PlaceOrderRequest {
  items: Array<{ productId: string; quantity: number; size?: string }>;
  email: string;
  zip: string;
  shippingMethod: ShippingMethod;
  promoCode?: string;
}

export const MAX_LINE_QUANTITY = 10;
export const MAX_ORDER_LINES = 20;

export function formatOrderNumber(sequence: number): string {
  return `ORD-${String(sequence).padStart(6, "0")}`;
}

export function orderUnits(order: Pick<Order, "lines">): number {
  return order.lines.reduce((sum, line) => sum + line.quantity, 0);
}
