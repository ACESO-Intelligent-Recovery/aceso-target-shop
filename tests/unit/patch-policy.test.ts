import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Reads the patchPolicy lists from .aceso/product.yaml. The file is simple
// YAML (two string lists), so a tiny reader keeps this test dependency-free.
function readPolicy(): { allow: string[]; deny: string[] } {
  const text = readFileSync(join(process.cwd(), ".aceso", "product.yaml"), "utf8");
  const section = text.slice(text.indexOf("patchPolicy:"));
  const lists: Record<string, string[]> = { allow: [], deny: [] };
  let current: string | null = null;
  for (const line of section.split(/\r?\n/)) {
    const key = /^ {2}(\w+):/.exec(line);
    if (key) {
      current = key[1] in lists ? key[1] : null;
      continue;
    }
    const item = /^ {4}- "(.+)"/.exec(line);
    if (item && current) lists[current].push(item[1]);
  }
  return { allow: lists.allow, deny: lists.deny };
}

// Same rules as the repair policy checker: `**` crosses folders, `*` and `?`
// stay inside one path segment.
function globToRegExp(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*" && pattern[i + 1] === "*") {
      i += pattern[i + 2] === "/" ? 2 : 1;
      source += ".*";
    } else if (ch === "*") {
      source += "[^/]*";
    } else if (ch === "?") {
      source += "[^/]";
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}

function isPatchable(path: string): boolean {
  const { allow, deny } = readPolicy();
  const matches = (patterns: string[]) => patterns.some((p) => globToRegExp(p).test(path));
  return !matches(deny) && matches(allow);
}

describe("lab shop patch policy", () => {
  it.each([
    "proxy.ts",
    "app/api/orders/route.ts",
    "app/api/orders/[id]/route.ts",
    "app/api/promo/validate/route.ts",
    "app/api/shipping/quote/route.ts",
    "lib/server/store.ts",
    "lib/server/order-service.ts",
    "app/checkout/page.tsx",
    "lib/cart.tsx",
  ])("allows repairs in %s", (path) => {
    expect(isPatchable(path)).toBe(true);
  });

  it.each([
    "app/api/auth/login/route.ts",
    "tests/unit/store.test.ts",
    "tests/e2e/lab-shop.spec.ts",
    ".env.local",
    "pnpm-lock.yaml",
    "next.config.ts",
    "middleware.ts",
  ])("keeps %s out of reach", (path) => {
    expect(isPatchable(path)).toBe(false);
  });
});
