// Security audit findings 1, 2 and 3: the once-per-customer promo is keyed on the
// caller's own identity, and the preview never answers for an email the caller names.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as postOrder } from "@/app/api/orders/route";
import { POST as validatePromo } from "@/app/api/promo/validate/route";
import { canonicalEmail, checkPromo, placeOrder } from "@/lib/server/order-service";
import { signSessionId } from "@/lib/server/session";
import { MemoryStore } from "@/lib/server/store";
import { SESSION_COOKIE, USER_COOKIE } from "@/lib/session";

const NOW = new Date("2026-12-10T12:00:00Z");
const SESSION_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SESSION_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SESSION_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const VICTIM_EMAIL = "victim@example.com";

function body(overrides: Record<string, unknown> = {}) {
  return {
    items: [{ productId: "prod-01", quantity: 1 }],
    email: VICTIM_EMAIL,
    zip: "94107",
    shippingMethod: "standard",
    ...overrides,
  };
}

async function errorOf(promise: Promise<unknown>) {
  return promise.then(
    () => undefined,
    (thrown: unknown) => thrown
  );
}

describe("canonicalEmail", () => {
  it.each([
    ["Victim@Example.com ", "victim@example.com"],
    ["victim+promo@example.com", "victim@example.com"],
    ["v.i.c.t.i.m+x@gmail.com", "victim@gmail.com"],
    ["victim@googlemail.com", "victim@gmail.com"],
    ["v.ictim@example.com", "v.ictim@example.com"],
    ["+tag@example.com", "+tag@example.com"],
    ["no-at-sign", "no-at-sign"],
  ])("%s -> %s", (input, expected) => {
    expect(canonicalEmail(input)).toBe(expected);
  });
});

describe("promo preview (checkPromo)", () => {
  it("does not reveal that another customer's email has used a code", async () => {
    const store = new MemoryStore();
    await placeOrder(store, body({ promoCode: "WELCOME10" }), { sessionId: SESSION_A }, NOW);
    // The caller (session B) cannot even pass an email any more; the answer is the
    // same as for a code that would apply.
    expect(await checkPromo(store, { code: "WELCOME10", subtotal: 100, shopper: { sessionId: SESSION_B } }, NOW)).toMatchObject({
      valid: true,
    });
    expect(await checkPromo(store, { code: "WELCOME10", subtotal: 100 }, NOW)).toMatchObject({ valid: true });
  });

  it("still tells the caller about its own session's and account's redemptions", async () => {
    const store = new MemoryStore();
    await placeOrder(store, body({ promoCode: "WELCOME10" }), { sessionId: SESSION_A, username: "synthetic-01" }, NOW);
    expect(await checkPromo(store, { code: "WELCOME10", subtotal: 100, shopper: { sessionId: SESSION_A } }, NOW)).toMatchObject({
      valid: false,
      reason: "already_used",
    });
    // Same account from another browser.
    expect(
      await checkPromo(store, { code: "WELCOME10", subtotal: 100, shopper: { sessionId: SESSION_B, username: "synthetic-01" } }, NOW)
    ).toMatchObject({ valid: false, reason: "already_used" });
  });
});

describe("once-per-customer at order time (placeOrder)", () => {
  it("refuses a second use from the same session with a fresh email", async () => {
    const store = new MemoryStore();
    await placeOrder(store, body({ promoCode: "WELCOME10", email: "first@example.com" }), { sessionId: SESSION_A }, NOW);
    const error = await errorOf(
      placeOrder(store, body({ promoCode: "WELCOME10", email: "second@example.com" }), { sessionId: SESSION_A }, NOW)
    );
    expect(error).toMatchObject({ status: 409, code: "promo_already_used" });
  });

  it("refuses a second use by the same account from another browser", async () => {
    const store = new MemoryStore();
    await placeOrder(store, body({ promoCode: "WELCOME10", email: "a@example.com" }), { sessionId: SESSION_A, username: "synthetic-02" }, NOW);
    const error = await errorOf(
      placeOrder(store, body({ promoCode: "WELCOME10", email: "b@example.com" }), { sessionId: SESSION_B, username: "synthetic-02" }, NOW)
    );
    expect(error).toMatchObject({ status: 409, code: "promo_already_used" });
  });

  it("refuses an aliased email (plus tag, Gmail dots) from another session", async () => {
    const store = new MemoryStore();
    await placeOrder(store, body({ promoCode: "WELCOME10", email: "shopper@gmail.com" }), { sessionId: SESSION_A }, NOW);
    for (const [sessionId, email] of [
      [SESSION_B, "shopper+again@gmail.com"],
      [SESSION_C, "s.h.o.p.p.e.r@googlemail.com"],
    ]) {
      const error = await errorOf(placeOrder(store, body({ promoCode: "WELCOME10", email }), { sessionId }, NOW));
      expect(error).toMatchObject({ status: 409, code: "promo_already_used" });
    }
  });

  it("lets a different customer use it", async () => {
    const store = new MemoryStore();
    await placeOrder(store, body({ promoCode: "WELCOME10", email: "one@example.com" }), { sessionId: SESSION_A }, NOW);
    const other = await placeOrder(store, body({ promoCode: "WELCOME10", email: "two@example.com" }), { sessionId: SESSION_B }, NOW);
    expect(other.promoCode).toBe("WELCOME10");
  });
});

describe("POST /api/promo/validate", () => {
  const SITE = "http://shop.test";
  function post(path: string, payload: unknown, cookies: string) {
    return new NextRequest(new URL(path, SITE), {
      method: "POST",
      headers: { "content-type": "application/json", cookie: cookies },
      body: JSON.stringify(payload),
    });
  }

  beforeEach(() => {
    (globalThis as { __labShopStore?: unknown }).__labShopStore = new MemoryStore();
    (globalThis as { __labShopOrderLimits?: unknown }).__labShopOrderLimits = undefined;
  });

  it("answers the same for a redeemed and an unknown email from another browser", async () => {
    const victim = `${SESSION_COOKIE}=${signSessionId(SESSION_A)}`;
    const placed = await postOrder(post("/api/orders", body({ promoCode: "WELCOME10" }), victim));
    expect(placed.status).toBe(201);

    const attacker = `${SESSION_COOKIE}=${signSessionId(SESSION_B)}`;
    const probe = async (email: string) =>
      (await validatePromo(post("/api/promo/validate", { code: "WELCOME10", subtotal: 100, email }, attacker))).json();
    const redeemed = await probe(VICTIM_EMAIL);
    const unknown = await probe("nobody@example.com");
    expect(redeemed).toEqual(unknown);
    expect(redeemed).toMatchObject({ valid: true, code: "WELCOME10" });
  });

  it("tells the shopper who used the code that it is used", async () => {
    const victim = `${SESSION_COOKIE}=${signSessionId(SESSION_A, "synthetic-04")}; ${USER_COOKIE}=synthetic-04`;
    await postOrder(post("/api/orders", body({ promoCode: "WELCOME10" }), victim));
    const response = await validatePromo(post("/api/promo/validate", { code: "WELCOME10", subtotal: 100 }, victim));
    expect(await response.json()).toMatchObject({ valid: false, reason: "already_used" });
  });
});
