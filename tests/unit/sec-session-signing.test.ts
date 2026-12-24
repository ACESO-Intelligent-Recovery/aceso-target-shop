// Security audit finding 6: the guest session id is signed by the server, rotated
// when the signed-in account changes, and marked Secure over https.
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { GET as getOrder } from "@/app/api/orders/[id]/route";
import { proxy } from "@/proxy";
import {
  DEV_ONLY_SESSION_SECRET,
  issueSessionToken,
  readShopper,
  sessionSecret,
  signSessionId,
  verifySessionToken,
} from "@/lib/server/session";
import { MemoryStore } from "@/lib/server/store";
import { placeOrder } from "@/lib/server/order-service";
import { SESSION_COOKIE, USER_COOKIE } from "@/lib/session";

const SITE = "http://shop.test";
const SESSION_ID = "66666666-6666-4666-8666-666666666666";
const SECRET = "test-secret-0123456789abcdef";

function request(url: string, cookies: Record<string, string> = {}, headers: Record<string, string> = {}) {
  const all = new Headers(headers);
  const cookieHeader = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  if (cookieHeader) all.set("cookie", cookieHeader);
  return new NextRequest(new URL(url, SITE), { headers: all });
}

function cookieReader(values: Record<string, string>) {
  const map = new Map(Object.entries(values));
  return { get: (name: string) => (map.has(name) ? { value: map.get(name)! } : undefined) };
}

describe("session token", () => {
  it("verifies a token the server signed, for the same account only", () => {
    const token = signSessionId(SESSION_ID, undefined, SECRET);
    expect(verifySessionToken(token, undefined, SECRET)).toBe(SESSION_ID);
    expect(verifySessionToken(token, "synthetic-01", SECRET)).toBeUndefined();
    const userToken = signSessionId(SESSION_ID, "synthetic-01", SECRET);
    expect(verifySessionToken(userToken, "synthetic-01", SECRET)).toBe(SESSION_ID);
    expect(verifySessionToken(userToken, "synthetic-02", SECRET)).toBeUndefined();
  });

  it.each([
    ["a bare UUID chosen by the client", SESSION_ID],
    ["a forged signature", `${SESSION_ID}.${"A".repeat(43)}`],
    ["a different id with a valid signature", `77777777-7777-4777-8777-777777777777.${signSessionId(SESSION_ID, undefined, SECRET).split(".")[1]}`],
    ["junk", "forged"],
    ["an empty value", ""],
  ])("rejects %s", (_label, token) => {
    expect(verifySessionToken(token, undefined, SECRET)).toBeUndefined();
  });

  it("rejects a token signed with another secret", () => {
    expect(verifySessionToken(signSessionId(SESSION_ID, undefined, "another-secret-123456"), undefined, SECRET)).toBeUndefined();
  });

  it("issues a new random id each time", () => {
    const a = verifySessionToken(issueSessionToken(undefined, SECRET), undefined, SECRET);
    const b = verifySessionToken(issueSessionToken(undefined, SECRET), undefined, SECRET);
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
  });

  it("takes the secret from LAB_SESSION_SECRET, else the dev-only fallback", () => {
    expect(sessionSecret({ LAB_SESSION_SECRET: SECRET })).toBe(SECRET);
    expect(sessionSecret({})).toBe(DEV_ONLY_SESSION_SECRET);
    expect(sessionSecret({ LAB_SESSION_SECRET: "short" })).toBe(DEV_ONLY_SESSION_SECRET);
    expect(DEV_ONLY_SESSION_SECRET).toMatch(/dev-only/i);
  });
});

describe("readShopper", () => {
  it("returns only a session id the server signed for the current account", () => {
    expect(readShopper(cookieReader({ [SESSION_COOKIE]: SESSION_ID }))).toEqual({});
    expect(readShopper(cookieReader({ [SESSION_COOKIE]: signSessionId(SESSION_ID) }))).toEqual({ sessionId: SESSION_ID });
    expect(
      readShopper(cookieReader({ [SESSION_COOKIE]: signSessionId(SESSION_ID), [USER_COOKIE]: "synthetic-01" }))
    ).toEqual({ username: "synthetic-01" });
    expect(
      readShopper(
        cookieReader({ [SESSION_COOKIE]: signSessionId(SESSION_ID, "synthetic-01"), [USER_COOKIE]: "synthetic-01" })
      )
    ).toEqual({ sessionId: SESSION_ID, username: "synthetic-01" });
  });
});

describe("proxy session cookie", () => {
  it("replaces a client-chosen UUID with a signed id of its own", () => {
    const response = proxy(request("/cart", { [SESSION_COOKIE]: SESSION_ID }));
    const issued = response.cookies.get(SESSION_COOKIE)?.value;
    expect(issued).toBeTruthy();
    expect(issued!.startsWith(SESSION_ID)).toBe(false);
    expect(verifySessionToken(issued)).toBeTruthy();
    // The handler of the same request sees the new value, not the planted one.
    expect(response.headers.get("x-middleware-request-cookie")).toContain(issued!);
  });

  it("rotates the id when a shopper signs in, and again when they sign out", () => {
    const guest = signSessionId(SESSION_ID);
    const signIn = proxy(request("/", { [SESSION_COOKIE]: guest, [USER_COOKIE]: "synthetic-01" }));
    const signedInToken = signIn.cookies.get(SESSION_COOKIE)?.value;
    expect(signedInToken).toBeTruthy();
    expect(verifySessionToken(signedInToken, "synthetic-01")).toBeTruthy();
    expect(verifySessionToken(signedInToken, "synthetic-01")).not.toBe(SESSION_ID);

    // Signed in and unchanged: kept.
    const again = proxy(request("/", { [SESSION_COOKIE]: signedInToken!, [USER_COOKIE]: "synthetic-01" }));
    expect(again.cookies.get(SESSION_COOKIE)).toBeUndefined();

    const signOut = proxy(request("/", { [SESSION_COOKIE]: signedInToken! }));
    const guestAgain = signOut.cookies.get(SESSION_COOKIE)?.value;
    expect(verifySessionToken(guestAgain)).toBeTruthy();
    expect(verifySessionToken(guestAgain)).not.toBe(verifySessionToken(signedInToken, "synthetic-01"));
  });

  it("sets Secure over https and behind a TLS proxy, but not over plain http", () => {
    expect(proxy(request("https://shop.example/")).cookies.get(SESSION_COOKIE)).toMatchObject({ secure: true });
    expect(
      proxy(request("http://127.0.0.1:3317/", {}, { "x-forwarded-proto": "https" })).cookies.get(SESSION_COOKIE)
    ).toMatchObject({ secure: true });
    expect(proxy(request("http://127.0.0.1:3317/")).cookies.get(SESSION_COOKIE)?.secure).toBeFalsy();
  });

  it("stops a planted UUID from reading the victim's guest order", async () => {
    const store = new MemoryStore();
    (globalThis as { __labShopStore?: unknown }).__labShopStore = store;
    // The attacker plants a UUID it knows; the proxy replaces it before the victim orders.
    const planted = "88888888-8888-4888-8888-888888888888";
    const victimToken = proxy(request("/checkout", { [SESSION_COOKIE]: planted })).cookies.get(SESSION_COOKIE)!.value;
    const victimSession = verifySessionToken(victimToken)!;
    const order = await placeOrder(
      store,
      { items: [{ productId: "prod-10", quantity: 1 }], email: "victim@example.com", zip: "94107", shippingMethod: "standard" },
      { sessionId: victimSession }
    );

    const attacker = await getOrder(request(`/api/orders/${order.id}`, { [SESSION_COOKIE]: planted }), {
      params: Promise.resolve({ id: order.id }),
    });
    expect(attacker.status).toBe(400);
    const victim = await getOrder(request(`/api/orders/${order.id}`, { [SESSION_COOKIE]: victimToken }), {
      params: Promise.resolve({ id: order.id }),
    });
    expect(victim.status).toBe(200);
  });
});
