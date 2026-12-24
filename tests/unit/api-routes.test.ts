import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as getOrder } from "@/app/api/orders/[id]/route";
import { GET as listOrders, POST as postOrder } from "@/app/api/orders/route";
import { POST as validatePromo } from "@/app/api/promo/validate/route";
import { GET as quote } from "@/app/api/shipping/quote/route";
import { signSessionId } from "@/lib/server/session";
import { MemoryStore } from "@/lib/server/store";
import { SESSION_COOKIE, USER_COOKIE } from "@/lib/session";

const SITE = "http://shop.test";
const SESSION_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_SESSION = "55555555-5555-4555-8555-555555555555";
// The cookies proxy.ts would have issued: signed, and bound to the signed-in account.
const GUEST = `${SESSION_COOKIE}=${signSessionId(SESSION_ID)}`;
const SIGNED_IN = `${SESSION_COOKIE}=${signSessionId(SESSION_ID, "synthetic-03")}; ${USER_COOKIE}=synthetic-03`;

function apiRequest(path: string, init: { method?: string; body?: unknown; rawBody?: string; cookies?: string } = {}) {
  const headers = new Headers({ "content-type": "application/json" });
  if (init.cookies !== undefined) headers.set("cookie", init.cookies);
  return new NextRequest(new URL(path, SITE), {
    method: init.method ?? "GET",
    headers,
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
    ...(init.rawBody !== undefined && { body: init.rawBody }),
  });
}

const ORDER = {
  items: [{ productId: "prod-10", quantity: 2 }],
  email: "synthetic-03@test.aceso.dev",
  zip: "94107",
  shippingMethod: "standard",
};

beforeEach(() => {
  // A fresh saved state for every test.
  (globalThis as { __labShopStore?: unknown }).__labShopStore = new MemoryStore();
  (globalThis as { __labShopOrderLimits?: unknown }).__labShopOrderLimits = undefined;
});

describe("GET /api/shipping/quote", () => {
  it("returns the delivery options", async () => {
    const response = quote(apiRequest("/api/shipping/quote?zip=94107"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.zone).toBe("contiguous");
    expect(body.options.map((option: { method: string }) => option.method)).toEqual(["standard", "express"]);
  });

  it("rejects a bad ZIP code", async () => {
    const response = quote(apiRequest("/api/shipping/quote?zip=12"));
    expect(response.status).toBe(422);
    expect(quote(apiRequest("/api/shipping/quote")).status).toBe(422);
  });
});

describe("POST /api/promo/validate", () => {
  it("applies a valid code", async () => {
    const response = await validatePromo(apiRequest("/api/promo/validate", { method: "POST", body: { code: "save25", subtotal: 200 } }));
    expect(await response.json()).toEqual({
      valid: true,
      code: "SAVE25",
      description: expect.any(String),
      discount: 25,
      freeExpress: false,
    });
  });

  it("explains why a code does not apply", async () => {
    const response = await validatePromo(apiRequest("/api/promo/validate", { method: "POST", body: { code: "SAVE25", subtotal: 20 } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ valid: false, reason: "below_minimum" });
  });

  it("rejects bad input", async () => {
    const noCode = await validatePromo(apiRequest("/api/promo/validate", { method: "POST", body: { subtotal: 20 } }));
    expect(noCode.status).toBe(422);
    const badSubtotal = await validatePromo(apiRequest("/api/promo/validate", { method: "POST", body: { code: "X", subtotal: "20" } }));
    expect(badSubtotal.status).toBe(422);
    const badJson = await validatePromo(apiRequest("/api/promo/validate", { method: "POST", rawBody: "{" }));
    expect(badJson.status).toBe(400);
  });
});

describe("/api/orders", () => {
  it("places an order and lets the same session read it back", async () => {
    const cookies = GUEST;
    const created = await postOrder(apiRequest("/api/orders", { method: "POST", body: ORDER, cookies }));
    expect(created.status).toBe(201);
    const { order } = await created.json();
    // 2 x $28.00 = $56.00 + 8% tax $4.48 = $60.48
    expect(order).toMatchObject({ id: "ORD-100001", amounts: { subtotal: 56, tax: 4.48, total: 60.48 } });

    const read = await getOrder(apiRequest(`/api/orders/${order.id}`, { cookies }), { params: Promise.resolve({ id: order.id }) });
    expect(read.status).toBe(200);
    expect((await read.json()).order.id).toBe(order.id);

    const otherBrowser = await getOrder(apiRequest(`/api/orders/${order.id}`, { cookies: `${SESSION_COOKIE}=${signSessionId(OTHER_SESSION)}` }), {
      params: Promise.resolve({ id: order.id }),
    });
    expect(otherBrowser.status).toBe(404);
  });

  it("needs a session to place an order", async () => {
    const response = await postOrder(apiRequest("/api/orders", { method: "POST", body: ORDER }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "missing_session" } });
  });

  it("returns 422 for an invalid order and 409 for a used promo", async () => {
    const cookies = GUEST;
    const invalid = await postOrder(apiRequest("/api/orders", { method: "POST", body: { ...ORDER, zip: "1" }, cookies }));
    expect(invalid.status).toBe(422);

    const withPromo = { ...ORDER, promoCode: "WELCOME10" };
    expect((await postOrder(apiRequest("/api/orders", { method: "POST", body: withPromo, cookies }))).status).toBe(201);
    const again = await postOrder(apiRequest("/api/orders", { method: "POST", body: withPromo, cookies }));
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { code: "promo_already_used" } });
  });

  it("lists the signed-in account's orders and refuses signed-out shoppers", async () => {
    const signedIn = SIGNED_IN;
    await postOrder(apiRequest("/api/orders", { method: "POST", body: ORDER, cookies: signedIn }));
    await postOrder(apiRequest("/api/orders", { method: "POST", body: ORDER, cookies: GUEST }));

    const list = await listOrders(apiRequest("/api/orders", { cookies: signedIn }));
    expect(list.status).toBe(200);
    expect((await list.json()).orders).toHaveLength(1);

    const signedOut = await listOrders(apiRequest("/api/orders", { cookies: GUEST }));
    expect(signedOut.status).toBe(401);
  });
});
