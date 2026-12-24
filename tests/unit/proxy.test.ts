import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import { config, isAccountPath, proxy } from "@/proxy";
import { signSessionId } from "@/lib/server/session";
import { SESSION_COOKIE, USER_COOKIE, safeNextPath } from "@/lib/session";

const SITE = "http://shop.test";
const SESSION_ID = "33333333-3333-4333-8333-333333333333";

function request(path: string, init: { method?: string; headers?: Record<string, string>; cookies?: Record<string, string> } = {}) {
  const headers = new Headers(init.headers);
  if (init.cookies) {
    headers.set(
      "cookie",
      Object.entries(init.cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join("; ")
    );
  }
  return new NextRequest(new URL(path, SITE), { method: init.method ?? "GET", headers });
}

describe("proxy matcher", () => {
  it.each([
    ["/", true],
    ["/checkout", true],
    ["/orders", true],
    ["/api/orders", true],
    ["/_next/static/chunks/app.js", false],
    ["/favicon.ico", false],
    ["/images/hero.png", false],
  ])("%s -> %s", (url, expected) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(expected);
  });
});

describe("session cookie", () => {
  it("gives a new browser a session id, on the response and on the forwarded request", () => {
    const response = proxy(request("/checkout"));
    const cookie = response.cookies.get(SESSION_COOKIE);
    expect(cookie?.value).toMatch(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    // The handler of this same request must see the new id.
    expect(response.headers.get("x-middleware-request-cookie")).toContain(cookie!.value);
    expect(response.headers.get("x-request-id")).toBeTruthy();
  });

  it("keeps an existing session id the server signed", () => {
    const response = proxy(request("/cart", { cookies: { [SESSION_COOKIE]: signSessionId(SESSION_ID) } }));
    expect(response.cookies.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("replaces a malformed session id", () => {
    const response = proxy(request("/cart", { cookies: { [SESSION_COOKIE]: "forged" } }));
    expect(response.cookies.get(SESSION_COOKIE)?.value).not.toBe("forged");
  });

  it("passes on the caller's request id", () => {
    const response = proxy(request("/", { headers: { "x-request-id": "abc-123" } }));
    expect(response.headers.get("x-request-id")).toBe("abc-123");
  });
});

describe("account pages", () => {
  it("knows which paths need sign-in", () => {
    expect(isAccountPath("/orders")).toBe(true);
    expect(isAccountPath("/orders/ORD-100001")).toBe(true);
    expect(isAccountPath("/ordersheet")).toBe(false);
    expect(isAccountPath("/checkout")).toBe(false);
  });

  it("sends a signed-out shopper to /login and back afterwards", () => {
    const response = proxy(request("/orders?page=2"));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/orders?page=2");
  });

  it("does not accept an unknown account name", () => {
    expect(proxy(request("/orders", { cookies: { [USER_COOKIE]: "mallory" } })).status).toBe(307);
  });

  it("lets a signed-in shopper through", () => {
    const response = proxy(request("/orders", { cookies: { [USER_COOKIE]: "synthetic-01", [SESSION_COOKIE]: SESSION_ID } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("API guard", () => {
  it("lets reads through", () => {
    expect(proxy(request("/api/shipping/quote?zip=94107")).headers.get("x-middleware-next")).toBe("1");
  });

  it("rejects a write that is not JSON", async () => {
    const response = proxy(request("/api/orders", { method: "POST", headers: { "content-type": "text/plain" } }));
    expect(response.status).toBe(415);
    expect(await response.json()).toMatchObject({ error: { code: "unsupported_media_type" } });
  });

  it("rejects a write from another site", async () => {
    const response = proxy(
      request("/api/orders", { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" } })
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "cross_origin" } });
  });

  it("accepts a JSON write from this site", () => {
    const response = proxy(
      request("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8", origin: SITE },
      })
    );
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  // Next reports nextUrl.host as localhost:<port> under `next start`, even
  // when the browser uses 127.0.0.1, so the guard reads the Host header.
  it("accepts a write served at 127.0.0.1 even when Next reports localhost", () => {
    const req = new NextRequest("http://localhost:3317/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json", host: "127.0.0.1:3317", origin: "http://127.0.0.1:3317" },
    });
    expect(proxy(req).headers.get("x-middleware-next")).toBe("1");
  });

  it("uses x-forwarded-host behind a reverse proxy", () => {
    const req = new NextRequest("http://127.0.0.1:3317/api/orders", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "127.0.0.1:3317",
        "x-forwarded-host": "shop.example",
        origin: "https://shop.example",
      },
    });
    expect(proxy(req).headers.get("x-middleware-next")).toBe("1");
  });

  it("still rejects another site when the Host header is 127.0.0.1", async () => {
    const req = new NextRequest("http://localhost:3317/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json", host: "127.0.0.1:3317", origin: "http://127.0.0.1:4000" },
    });
    const response = proxy(req);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "cross_origin" } });
  });
});

describe("safeNextPath", () => {
  it("allows only same-site paths", () => {
    expect(safeNextPath("/orders")).toBe("/orders");
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath("https://evil.example")).toBe("/");
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("/\\evil.example")).toBe("/");
  });
});
