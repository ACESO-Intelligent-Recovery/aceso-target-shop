import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  CANARY_ROUTE_FLAGS,
  cohortFromFlagValue,
  cohortProperties,
  flagKeyForPath,
  syntheticBootstrap,
  withCohort,
} from "@/lib/canary-cohort";

// The routes with a flagKey in .aceso/product.yaml (simple YAML: a tiny reader keeps the
// test dependency-free, like patch-policy.test.ts).
function productYamlFlags(): Array<{ path: string; flagKey: string }> {
  const text = readFileSync(join(process.cwd(), ".aceso", "product.yaml"), "utf8");
  const section = text.slice(text.indexOf("routes:"), text.indexOf("patchPolicy:"));
  const routes: Array<{ path: string; flagKey?: string }> = [];
  for (const line of section.split(/\r?\n/)) {
    const path = /^ {2}- path: "(.+)"/.exec(line);
    if (path) routes.push({ path: path[1] });
    const flag = /^ {4}flagKey: "(.+)"/.exec(line);
    if (flag && routes.length > 0) routes[routes.length - 1].flagKey = flag[1];
  }
  return routes
    .filter((r): r is { path: string; flagKey: string } => Boolean(r.flagKey))
    .map((r) => ({ path: r.path, flagKey: r.flagKey }));
}

const flags = (values: Record<string, unknown>) => (key: string) => values[key];

describe("canary route flags", () => {
  it("match the routes and flag keys in .aceso/product.yaml", () => {
    expect(productYamlFlags()).toEqual([...CANARY_ROUTE_FLAGS]);
  });

  it("find the flag of a route, its sub-paths and a trailing slash, nothing else", () => {
    expect(flagKeyForPath("/checkout")).toBe("aceso-canary-checkout");
    expect(flagKeyForPath("/checkout/")).toBe("aceso-canary-checkout");
    expect(flagKeyForPath("/checkout/review")).toBe("aceso-canary-checkout");
    expect(flagKeyForPath("/search?q=keyboard")).toBe("aceso-canary-search");
    expect(flagKeyForPath("/checkouts")).toBeUndefined();
    expect(flagKeyForPath("/cart")).toBeUndefined();
    expect(flagKeyForPath("/login")).toBeUndefined(); // human-only route, no flag
    expect(flagKeyForPath("/")).toBeUndefined();
    expect(flagKeyForPath(undefined)).toBeUndefined();
  });
});

describe("cohortFromFlagValue", () => {
  it("maps a boolean rollout flag", () => {
    expect(cohortFromFlagValue(true)).toBe("canary");
    expect(cohortFromFlagValue(false)).toBe("control");
  });

  it("maps a multivariate flag: control is control, any other variant is canary", () => {
    expect(cohortFromFlagValue("control")).toBe("control");
    expect(cohortFromFlagValue("canary")).toBe("canary");
    expect(cohortFromFlagValue("test")).toBe("canary");
  });

  it("gives no cohort when there is no flag value", () => {
    expect(cohortFromFlagValue(undefined)).toBeUndefined();
    expect(cohortFromFlagValue(null)).toBeUndefined();
    expect(cohortFromFlagValue("")).toBeUndefined();
    expect(cohortFromFlagValue({})).toBeUndefined();
  });
});

describe("cohortProperties", () => {
  it("labels an event from the flag of its own route only", () => {
    const read = flags({ "aceso-canary-checkout": true, "aceso-canary-search": false });
    expect(cohortProperties("/checkout", read)).toEqual({
      aceso_cohort: "canary",
      aceso_cohort_flag: "aceso-canary-checkout",
    });
    expect(cohortProperties("/search", read)).toEqual({
      aceso_cohort: "control",
      aceso_cohort_flag: "aceso-canary-search",
    });
    expect(cohortProperties("/cart", read)).toEqual({});
  });

  it("changes nothing when the flag does not exist or flags have not loaded", () => {
    expect(cohortProperties("/checkout", flags({}))).toEqual({});
  });

  it("changes nothing when reading the flag throws", () => {
    const read = () => {
      throw new Error("posthog not ready");
    };
    expect(cohortProperties("/checkout", read)).toEqual({});
  });

  it("is the same on every read for one visitor (the flag value is what decides)", () => {
    const read = flags({ "aceso-canary-checkout": false });
    const first = cohortProperties("/checkout", read);
    for (let i = 0; i < 5; i++) expect(cohortProperties("/checkout", read)).toEqual(first);
  });
});

describe("withCohort (PostHog before_send)", () => {
  const read = flags({ "aceso-canary-checkout": true });

  it("adds the label from the event's $current_url", () => {
    const event = {
      event: "$pageview",
      properties: { $current_url: "https://shop.test/checkout?x=1", synthetic: true },
    };
    expect(withCohort(event, read)).toEqual({
      event: "$pageview",
      properties: {
        $current_url: "https://shop.test/checkout?x=1",
        synthetic: true,
        aceso_cohort: "canary",
        aceso_cohort_flag: "aceso-canary-checkout",
      },
    });
  });

  it("keeps a label the event already has (trackEvent sets it on the page it was sent from)", () => {
    const event = {
      event: "checkout_completed",
      properties: {
        $current_url: "https://shop.test/order-success",
        aceso_cohort: "control",
        aceso_cohort_flag: "aceso-canary-checkout",
      },
    };
    expect(withCohort(event, read)).toBe(event);
  });

  it("never drops an event: unflagged routes, null events and a failing reader pass through", () => {
    const cart = { event: "$pageview", properties: { $current_url: "https://shop.test/cart" } };
    expect(withCohort(cart, read)).toBe(cart);
    expect(withCohort(null, read)).toBeNull();
    const failing = vi.fn(() => {
      throw new Error("boom");
    });
    const checkout = { event: "x", properties: { $current_url: "https://shop.test/checkout" } };
    expect(withCohort(checkout, failing)).toBe(checkout);
  });
});

describe("syntheticBootstrap", () => {
  const raw = {
    distinctID: "synthetic-00042",
    featureFlags: { "aceso-canary-checkout": true, junk: 3, empty: "" },
  };

  it("is used only for synthetic traffic", () => {
    expect(syntheticBootstrap(raw, false)).toBeUndefined();
    expect(syntheticBootstrap(raw, true)).toEqual({
      distinctID: "synthetic-00042",
      isIdentifiedID: false,
      featureFlags: { "aceso-canary-checkout": true },
    });
  });

  it("ignores anything that is not a synthetic identity", () => {
    expect(syntheticBootstrap(undefined, true)).toBeUndefined();
    expect(syntheticBootstrap({ distinctID: "real-user@example.com" }, true)).toBeUndefined();
    expect(syntheticBootstrap({ distinctID: 42 }, true)).toBeUndefined();
    expect(syntheticBootstrap({ distinctID: "synthetic-00001" }, true)).toEqual({
      distinctID: "synthetic-00001",
      isIdentifiedID: false,
    });
  });
});
