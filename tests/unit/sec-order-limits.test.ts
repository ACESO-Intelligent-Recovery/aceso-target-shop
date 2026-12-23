// Security audit finding 4: order placement is rate limited, the saved state is
// capped, and large request bodies are refused before they are parsed.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as postOrder } from "@/app/api/orders/route";
import { MAX_JSON_BODY_BYTES, readJson } from "@/lib/server/http";
import { placeOrder } from "@/lib/server/order-service";
import {
  DEFAULT_ORDERS_PER_IP_PER_MINUTE,
  DEFAULT_ORDERS_PER_SESSION_PER_MINUTE,
  RateLimiter,
  checkOrderRateLimit,
  createOrderRateLimits,
} from "@/lib/server/rate-limit";
import { signSessionId } from "@/lib/server/session";
import { MAX_STORED_ORDERS, MAX_STORED_REDEMPTIONS, MemoryStore, capState, emptyState } from "@/lib/server/store";
import { SESSION_COOKIE } from "@/lib/session";

const SITE = "http://shop.test";
const ORDER = {
  items: [{ productId: "prod-10", quantity: 1 }],
  email: "limits@test.aceso.dev",
  zip: "94107",
  shippingMethod: "standard",
};

function sessionId(n: number): string {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
}

function orderRequest(session: string, headers: Record<string, string> = {}) {
  return new NextRequest(new URL("/api/orders", SITE), {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `${SESSION_COOKIE}=${signSessionId(session)}`, ...headers },
    body: JSON.stringify(ORDER),
  });
}

beforeEach(() => {
  (globalThis as { __labShopStore?: unknown }).__labShopStore = new MemoryStore();
  (globalThis as { __labShopOrderLimits?: unknown }).__labShopOrderLimits = undefined;
});

describe("RateLimiter", () => {
  it("allows up to the limit in the window, then refuses until the window moves on", () => {
    const limiter = new RateLimiter(3, 1000);
    expect([0, 10, 20].map((t) => limiter.take("k", t))).toEqual([true, true, true]);
    expect(limiter.take("k", 30)).toBe(false);
    expect(limiter.take("other", 30)).toBe(true);
    expect(limiter.take("k", 1001)).toBe(true);
  });

  it("keeps at most maxKeys keys", () => {
    const limiter = new RateLimiter(1, 1000, 2);
    limiter.take("a", 0);
    limiter.take("b", 0);
    limiter.take("c", 0);
    // "a" was dropped, so it starts afresh.
    expect(limiter.take("a", 1)).toBe(true);
    expect(limiter.take("c", 1)).toBe(false);
  });
});

describe("order rate limit", () => {
  it("has defaults far above what one shopper or the synthetic traffic needs", () => {
    expect(DEFAULT_ORDERS_PER_SESSION_PER_MINUTE).toBeGreaterThanOrEqual(10);
    // 12 runs x every journey per 5 minutes, from one address.
    expect(DEFAULT_ORDERS_PER_IP_PER_MINUTE).toBeGreaterThanOrEqual(200);
    const limits = createOrderRateLimits({ LAB_ORDER_LIMIT_PER_SESSION: "2", LAB_ORDER_LIMIT_PER_IP: "nope" });
    expect(limits.perSession.limit).toBe(2);
    expect(limits.perIp.limit).toBe(DEFAULT_ORDERS_PER_IP_PER_MINUTE);
  });

  it("refuses with 429 once a session has placed too many orders", async () => {
    const session = sessionId(1);
    for (let i = 0; i < DEFAULT_ORDERS_PER_SESSION_PER_MINUTE; i++) {
      expect((await postOrder(orderRequest(session))).status).toBe(201);
    }
    const refused = await postOrder(orderRequest(session));
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: { code: "rate_limited" } });
    // Another browser is not affected.
    expect((await postOrder(orderRequest(sessionId(2)))).status).toBe(201);
  });

  it("limits one client address across many sessions", () => {
    const limits = createOrderRateLimits({ LAB_ORDER_LIMIT_PER_IP: "3" });
    for (let i = 0; i < 3; i++) checkOrderRateLimit({ sessionId: sessionId(i), ip: "203.0.113.9" }, limits, 0);
    expect(() => checkOrderRateLimit({ sessionId: sessionId(9), ip: "203.0.113.9" }, limits, 0)).toThrow(
      expect.objectContaining({ status: 429, code: "rate_limited" })
    );
    // No address header: only the session limit applies.
    expect(() => checkOrderRateLimit({ sessionId: sessionId(10) }, limits, 0)).not.toThrow();
  });

  it("reads the client address from x-forwarded-for in the route", async () => {
    (globalThis as { __labShopOrderLimits?: unknown }).__labShopOrderLimits = createOrderRateLimits({
      LAB_ORDER_LIMIT_PER_IP: "2",
    });
    const ip = { "x-forwarded-for": "198.51.100.7, 10.0.0.1" };
    expect((await postOrder(orderRequest(sessionId(1), ip))).status).toBe(201);
    expect((await postOrder(orderRequest(sessionId(2), ip))).status).toBe(201);
    expect((await postOrder(orderRequest(sessionId(3), ip))).status).toBe(429);
    expect((await postOrder(orderRequest(sessionId(4), { "x-forwarded-for": "198.51.100.8" }))).status).toBe(201);
  });
});

describe("state cap", () => {
  it("drops the oldest orders and redemptions past the cap", () => {
    const state = emptyState();
    const template = { status: "processing", sessionId: sessionId(1) } as unknown as (typeof state.orders)[number];
    state.orders = Array.from({ length: MAX_STORED_ORDERS + 3 }, (_, i) => ({ ...template, id: `ORD-${i}` }));
    state.promoRedemptions = Array.from({ length: MAX_STORED_REDEMPTIONS + 2 }, (_, i) => ({
      code: "SAVE25",
      email: "x@y.co",
      orderId: `ORD-${i}`,
      redeemedAt: "x",
    }));
    capState(state);
    expect(state.orders).toHaveLength(MAX_STORED_ORDERS);
    expect(state.orders[0].id).toBe("ORD-3");
    expect(state.orders.at(-1)!.id).toBe(`ORD-${MAX_STORED_ORDERS + 2}`);
    expect(state.promoRedemptions).toHaveLength(MAX_STORED_REDEMPTIONS);
    expect(state.promoRedemptions[0].orderId).toBe("ORD-2");
  });

  it("is applied on every update, keeping order numbers rising", async () => {
    const initial = emptyState();
    const template = { status: "processing", sessionId: sessionId(1) } as unknown as (typeof initial.orders)[number];
    initial.orders = Array.from({ length: MAX_STORED_ORDERS }, (_, i) => ({ ...template, id: `OLD-${i}` }));
    const store = new MemoryStore(initial);
    const order = await placeOrder(store, ORDER, { sessionId: sessionId(1) });
    const state = await store.read();
    expect(state.orders).toHaveLength(MAX_STORED_ORDERS);
    expect(state.orders[0].id).toBe("OLD-1");
    expect(state.orders.at(-1)!.id).toBe(order.id);
  });
});

describe("readJson body limit", () => {
  function raw(body: BodyInit, headers: Record<string, string> = {}) {
    return new Request(new URL("/api/orders", SITE), {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
      ...(body instanceof ReadableStream && { duplex: "half" }),
    } as RequestInit);
  }

  it("reads a normal body", async () => {
    expect(await readJson(raw(JSON.stringify(ORDER)))).toEqual(ORDER);
  });

  it("refuses a declared length over the limit without reading", async () => {
    const request = raw("{}", { "content-length": String(MAX_JSON_BODY_BYTES + 1) });
    await expect(readJson(request)).rejects.toMatchObject({ status: 413, code: "payload_too_large" });
  });

  it("refuses a streamed body that grows past the limit", async () => {
    const chunk = new TextEncoder().encode(" ".repeat(16 * 1024));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ > 10) controller.close();
        else controller.enqueue(chunk);
      },
    });
    await expect(readJson(raw(stream))).rejects.toMatchObject({ status: 413, code: "payload_too_large" });
  });

  it("still answers 400 for broken or empty JSON", async () => {
    await expect(readJson(raw("{"))).rejects.toMatchObject({ status: 400, code: "invalid_json" });
    await expect(readJson(raw(""))).rejects.toMatchObject({ status: 400, code: "invalid_json" });
  });

  it("answers 413 from the order route", async () => {
    const big = { ...ORDER, padding: "x".repeat(MAX_JSON_BODY_BYTES) };
    const request = new NextRequest(new URL("/api/orders", SITE), {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SESSION_COOKIE}=${signSessionId(sessionId(5))}` },
      body: JSON.stringify(big),
    });
    const response = await postOrder(request);
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: "payload_too_large" } });
  });
});
