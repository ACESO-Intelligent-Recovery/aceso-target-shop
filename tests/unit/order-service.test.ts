import { describe, expect, it } from "vitest";
import {
  OrderError,
  checkPromo,
  findOrder,
  listOrders,
  parsePlaceOrderRequest,
  placeOrder,
} from "@/lib/server/order-service";
import { MemoryStore } from "@/lib/server/store";

const NOW = new Date("2026-12-10T12:00:00Z");
const SHOPPER = { sessionId: "11111111-1111-4111-8111-111111111111", username: "synthetic-01" };
const GUEST = { sessionId: "22222222-2222-4222-8222-222222222222" };

function body(overrides: Record<string, unknown> = {}) {
  return {
    items: [{ productId: "prod-01", quantity: 1 }],
    email: "Synthetic-01@test.aceso.dev",
    zip: "94107",
    shippingMethod: "standard",
    ...overrides,
  };
}

async function expectOrderError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown
  );
  expect(error).toBeInstanceOf(OrderError);
  expect(error).toMatchObject({ status, code });
}

describe("parsePlaceOrderRequest", () => {
  it("drops a blank promo code", () => {
    expect(parsePlaceOrderRequest(body({ promoCode: "  " }))).not.toHaveProperty("promoCode");
  });

  it.each([
    [null, "invalid_body"],
    [body({ items: [] }), "empty_order"],
    [body({ items: [{ productId: "prod-01", quantity: 0 }] }), "invalid_quantity"],
    [body({ items: [{ productId: "prod-01", quantity: 1.5 }] }), "invalid_quantity"],
    [body({ items: [{ productId: "prod-01", quantity: 11 }] }), "invalid_quantity"],
    [body({ items: [{ quantity: 1 }] }), "invalid_item"],
    [body({ email: "not-an-email" }), "invalid_email"],
    [body({ zip: 94107 }), "invalid_zip"],
    [body({ shippingMethod: "overnight" }), "invalid_shipping_method"],
    [body({ promoCode: 10 }), "invalid_promo"],
  ])("rejects a bad request (%#: %s)", (input, code) => {
    expect(() => parsePlaceOrderRequest(input)).toThrow(OrderError);
    try {
      parsePlaceOrderRequest(input);
    } catch (error) {
      expect(error).toMatchObject({ status: 422, code });
    }
  });
});

describe("placeOrder", () => {
  it("prices the order from the catalogue and saves it", async () => {
    const store = new MemoryStore();
    const order = await placeOrder(store, body(), SHOPPER, NOW);
    expect(order).toMatchObject({
      id: "ORD-100001",
      status: "processing",
      username: "synthetic-01",
      email: "synthetic-01@test.aceso.dev",
      shipping: { method: "standard", zone: "contiguous", zip: "94107", businessDays: 5 },
      amounts: { subtotal: 199.99, discount: 0, shipping: 0, tax: 16, total: 215.99 },
    });
    expect(order.lines).toEqual([
      { productId: "prod-01", name: expect.any(String), unitPrice: 199.99, quantity: 1, lineTotal: 199.99 },
    ]);
    const state = await store.read();
    expect(state.orders).toHaveLength(1);
    expect(state.nextOrderNumber).toBe(100002);
  });

  it("ignores any price the browser sends", async () => {
    const order = await placeOrder(
      new MemoryStore(),
      body({ items: [{ productId: "prod-01", quantity: 2, price: 1 }], total: 1 }),
      GUEST,
      NOW
    );
    expect(order.amounts.subtotal).toBe(399.98);
    expect(order).not.toHaveProperty("username");
  });

  it("records the size of sized products and fills in the default", async () => {
    const order = await placeOrder(
      new MemoryStore(),
      body({ items: [{ productId: "prod-07", quantity: 1, size: "L" }, { productId: "prod-06", quantity: 1 }] }),
      GUEST,
      NOW
    );
    expect(order.lines.map((line) => line.size)).toEqual(["L", "M"]);
  });

  it("rejects unknown products and sizes a product does not come in", async () => {
    const store = new MemoryStore();
    await expectOrderError(placeOrder(store, body({ items: [{ productId: "prod-99", quantity: 1 }] }), GUEST, NOW), 422, "unknown_product");
    await expectOrderError(
      placeOrder(store, body({ items: [{ productId: "prod-07", quantity: 1, size: "UK 9" }] }), GUEST, NOW),
      422,
      "invalid_size"
    );
    await expectOrderError(
      placeOrder(store, body({ items: [{ productId: "prod-01", quantity: 1, size: "M" }] }), GUEST, NOW),
      422,
      "invalid_size"
    );
    await expectOrderError(placeOrder(store, body({ zip: "941" }), GUEST, NOW), 422, "invalid_zip");
    expect((await store.read()).orders).toHaveLength(0);
  });

  it("charges express delivery, more to remote ZIP codes", async () => {
    const store = new MemoryStore();
    const express = await placeOrder(store, body({ shippingMethod: "express" }), GUEST, NOW);
    expect(express.amounts).toMatchObject({ shipping: 14.99, tax: 16, total: 230.98 });
    const remote = await placeOrder(store, body({ shippingMethod: "express", zip: "99501" }), GUEST, NOW);
    expect(remote.shipping).toMatchObject({ zone: "remote", businessDays: 3 });
    expect(remote.amounts.shipping).toBe(29.99);
  });

  it("applies a promo, records the redemption, and refuses a second use by the same email", async () => {
    const store = new MemoryStore();
    const order = await placeOrder(store, body({ promoCode: "welcome10" }), SHOPPER, NOW);
    expect(order.promoCode).toBe("WELCOME10");
    // 199.99 - 20.00 = 179.99; tax 14.40; total 194.39
    expect(order.amounts).toMatchObject({ discount: 20, tax: 14.4, total: 194.39 });
    expect((await store.read()).promoRedemptions).toEqual([
      {
        code: "WELCOME10",
        email: "synthetic-01@test.aceso.dev",
        orderId: order.id,
        redeemedAt: NOW.toISOString(),
        sessionId: SHOPPER.sessionId,
        username: SHOPPER.username,
      },
    ]);

    await expectOrderError(placeOrder(store, body({ promoCode: "WELCOME10" }), SHOPPER, NOW), 409, "promo_already_used");
    // A different customer may still use it.
    const other = await placeOrder(store, body({ promoCode: "WELCOME10", email: "synthetic-02@test.aceso.dev" }), GUEST, NOW);
    expect(other.promoCode).toBe("WELCOME10");
    expect((await store.read()).orders).toHaveLength(2);
  });

  it("makes express free with SHIPFREE but leaves standard as it was", async () => {
    const store = new MemoryStore();
    const express = await placeOrder(store, body({ shippingMethod: "express", promoCode: "SHIPFREE" }), GUEST, NOW);
    expect(express.amounts).toMatchObject({ shipping: 0, discount: 0, total: 215.99 });
    const below = placeOrder(
      store,
      body({ items: [{ productId: "prod-10", quantity: 1 }], shippingMethod: "express", promoCode: "SHIPFREE" }),
      GUEST,
      NOW
    );
    await expectOrderError(below, 409, "promo_below_minimum");
  });

  it("gives every order of a busy moment its own number", async () => {
    const store = new MemoryStore();
    const orders = await Promise.all(Array.from({ length: 10 }, () => placeOrder(store, body(), GUEST, NOW)));
    expect(new Set(orders.map((order) => order.id)).size).toBe(10);
  });
});

describe("checkPromo", () => {
  it("sees redemptions saved by earlier orders of this session but does not redeem", async () => {
    const store = new MemoryStore();
    expect(await checkPromo(store, { code: "WELCOME10", subtotal: 100, shopper: GUEST }, NOW)).toMatchObject({ valid: true });
    expect((await store.read()).promoRedemptions).toHaveLength(0);
    await placeOrder(store, body({ promoCode: "WELCOME10", email: "a@b.co" }), GUEST, NOW);
    expect(await checkPromo(store, { code: "welcome10", subtotal: 100, shopper: GUEST }, NOW)).toMatchObject({
      valid: false,
      reason: "already_used",
    });
  });
});

describe("finding orders", () => {
  it("shows an order only to the session or account that placed it", async () => {
    const store = new MemoryStore();
    const mine = await placeOrder(store, body(), SHOPPER, NOW);
    const guest = await placeOrder(store, body(), GUEST, NOW);

    expect(await findOrder(store, mine.id, SHOPPER)).toMatchObject({ id: mine.id });
    // Same account from another browser.
    expect(await findOrder(store, mine.id, { sessionId: GUEST.sessionId, username: "synthetic-01" })).toBeDefined();
    expect(await findOrder(store, mine.id, GUEST)).toBeUndefined();
    expect(await findOrder(store, guest.id, GUEST)).toBeDefined();
    expect(await findOrder(store, guest.id, { sessionId: SHOPPER.sessionId })).toBeUndefined();
  });

  it("lists an account's orders newest first", async () => {
    const store = new MemoryStore();
    await placeOrder(store, body(), SHOPPER, new Date("2026-12-01T00:00:00Z"));
    await placeOrder(store, body(), GUEST, new Date("2026-12-02T00:00:00Z"));
    await placeOrder(store, body(), SHOPPER, new Date("2026-12-03T00:00:00Z"));
    const orders = await listOrders(store, "synthetic-01");
    expect(orders.map((order) => order.id)).toEqual(["ORD-100003", "ORD-100001"]);
    expect(await listOrders(store, "synthetic-02")).toEqual([]);
  });
});
