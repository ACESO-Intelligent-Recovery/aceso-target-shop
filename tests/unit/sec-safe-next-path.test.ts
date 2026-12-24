// Security audit finding 5: the post-login path cannot be turned into an off-site URL.
import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/session";

describe("safeNextPath", () => {
  it.each([
    ["/orders", "/orders"],
    ["/orders?page=2", "/orders?page=2"],
    ["/orders#latest", "/orders#latest"],
    ["/search?q=red%20shoes", "/search?q=red%20shoes"],
    // An encoded tab is a literal path segment, not a scheme-relative URL.
    ["/%09/evil.example", "/%09/evil.example"],
  ])("keeps the same-site path %j", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    "/\t\n/evil.example",
    "/ /evil.example",
    "/\u0000/evil.example",
    "/\u001f/evil.example",
    "/\u007f/evil.example",
    "/\\evil.example",
    "\\/evil.example",
    "//evil.example",
    "https://evil.example",
    "javascript:alert(1)",
    "orders",
    "",
  ])("falls back for %j", (input) => {
    expect(safeNextPath(input)).toBe("/");
    expect(safeNextPath(input, "/account")).toBe("/account");
  });

  it("falls back for null and undefined", () => {
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath(undefined)).toBe("/");
  });

  it("never returns something a browser would read as another origin", () => {
    const tricky = ["/\t/evil.example", "/\n\n/evil.example", "/./\t/evil.example", "/%2F%2Fevil.example"];
    for (const value of tricky) {
      const result = safeNextPath(value);
      const resolved = new URL(result, "https://shop.example");
      expect(resolved.origin).toBe("https://shop.example");
    }
  });
});
