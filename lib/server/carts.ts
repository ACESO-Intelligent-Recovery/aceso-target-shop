/**
 * Server carts. A browser keeps its cart id; the lines live in the saved state.
 * Every change answers with the whole cart, priced, and the changes it refused.
 */

import { productSize } from "../cart-items";
import { MAX_LINE_QUANTITY, type OrderLine } from "../orders";
import { roundMoney } from "../pricing";
import { getProductById } from "../products";
import { OrderError, buildLines, parseItems } from "./order-service";
import type { ShopState, StateStore } from "./store";

export type CartLineRecord = Pick<OrderLine, "productId" | "size" | "quantity"> & { id: string };
export type CartAnswer = { cart: { id: string; lines: (CartLineRecord & Pick<OrderLine, "unitPrice" | "lineTotal">)[]; subtotal: number }; errors: string[] };

const CART_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOO_MANY = `You can buy at most ${MAX_LINE_QUANTITY} of one item.`;

function addItem(lines: CartLineRecord[], item: ReturnType<typeof parseItems>[number]): string[] {
  const product = getProductById(item.productId);
  const size = product && productSize(product, item.size as CartLineRecord["size"]);
  const line = lines.find((candidate) => candidate.productId === item.productId && candidate.size === size);
  const quantity = (line?.quantity ?? 0) + item.quantity;
  if (quantity > MAX_LINE_QUANTITY) return [TOO_MANY];
  if (line) line.quantity = quantity;
  else lines.push({ id: crypto.randomUUID(), productId: item.productId, quantity, ...(size && { size }) });
  return [];
}

function lineIndex(lines: CartLineRecord[], lineId: string): number {
  const index = lines.findIndex((line) => line.id === lineId);
  if (index < 0) throw new OrderError(404, "line_not_found", "That item is not in this cart.");
  return index;
}

/** Runs one change on cart `id` and answers with the priced cart. */
async function changeCart(store: StateStore, id: string, change: (lines: CartLineRecord[], state: ShopState) => string[]): Promise<CartAnswer> {
  if (!CART_ID_PATTERN.test(id)) throw new OrderError(404, "cart_not_found", "No such cart.");
  return store.update((state) => {
    const lines = (state.carts[id] ??= []);
    const errors = change(lines, state);
    const prices = buildLines(lines);
    const priced = lines.map((line, index) => ({ ...line, unitPrice: prices[index].unitPrice, lineTotal: prices[index].lineTotal }));
    return { cart: { id, lines: priced, subtotal: roundMoney(priced.reduce((sum, line) => sum + line.lineTotal, 0)) }, errors };
  });
}

/** PUT {items}: the browser's saved cart replaces the lines; lines that stay keep their ids. */
export function replaceCart(store: StateStore, id: string, body: unknown): Promise<CartAnswer> {
  const items = parseItems(Array.isArray((body as { items?: unknown })?.items) ? (body as { items: unknown[] }).items : []);
  buildLines(items);
  return changeCart(store, id, (lines) => {
    const next: CartLineRecord[] = [];
    const errors = items.flatMap((item) => addItem(next, item));
    for (const line of next) line.id = lines.find((old) => old.productId === line.productId && old.size === line.size)?.id ?? line.id;
    lines.splice(0, lines.length, ...next);
    return errors;
  });
}

/** POST {productId, size?, quantity}: adds units to the cart. */
export function addToCart(store: StateStore, id: string, body: unknown): Promise<CartAnswer> {
  const [item] = parseItems([body]);
  buildLines([item]);
  return changeCart(store, id, (lines) => addItem(lines, item));
}

/** PATCH {quantity}: sets one line's quantity. */
export function setLineQuantity(store: StateStore, id: string, lineId: string, body: unknown): Promise<CartAnswer> {
  const quantity = (body as { quantity?: unknown })?.quantity;
  if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1) {
    throw new OrderError(422, "invalid_quantity", "The quantity must be a whole number from 1.");
  }
  return changeCart(store, id, (lines) => {
    const index = lineIndex(lines, lineId);
    if (quantity > MAX_LINE_QUANTITY) return [TOO_MANY];
    lines[index].quantity = quantity;
    return [];
  });
}

/** DELETE: removes one line from the cart. */
export function removeLine(store: StateStore, id: string, lineId: string): Promise<CartAnswer> {
  return changeCart(store, id, (_lines, state) => {
    const lines = Object.values(state.carts).find((cart) => cart.some((line) => line.id === lineId)) ?? [];
    lines.splice(lineIndex(lines, lineId), 1);
    return [];
  });
}
