import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getFeatureFlag = vi.fn();
const fakePosthog = { __loaded: true, getFeatureFlag };
vi.mock("posthog-js", () => ({ default: fakePosthog }));

const { isFixEnabled, parseFixFlags } = await import("@/lib/flags");

const CHECKOUT = "aceso-canary-checkout";

describe("parseFixFlags (ACESO_FIX_FLAGS)", () => {
  it("reads one key or a comma-separated list", () => {
    expect(parseFixFlags(CHECKOUT)).toEqual([CHECKOUT]);
    expect(parseFixFlags(` ${CHECKOUT} , aceso-canary-search,,`)).toEqual([CHECKOUT, "aceso-canary-search"]);
    expect(parseFixFlags([CHECKOUT, CHECKOUT])).toEqual([CHECKOUT]);
  });

  it("drops anything that is not a flag key", () => {
    expect(parseFixFlags(undefined)).toEqual([]);
    expect(parseFixFlags("")).toEqual([]);
    expect(parseFixFlags(42)).toEqual([]);
    expect(parseFixFlags("a b,<script>,ok-key")).toEqual(["ok-key"]);
  });
});

describe("isFixEnabled", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {});
    getFeatureFlag.mockReset();
    fakePosthog.__loaded = true;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is false with neither a flag nor ACESO_FIX_FLAGS: no behaviour change", () => {
    getFeatureFlag.mockReturnValue(undefined);
    expect(isFixEnabled(CHECKOUT)).toBe(false);
  });

  it("follows the PostHog flag for this visitor, the same rule as aceso_cohort", () => {
    getFeatureFlag.mockReturnValue(true);
    expect(isFixEnabled(CHECKOUT)).toBe(true);
    getFeatureFlag.mockReturnValue("canary");
    expect(isFixEnabled(CHECKOUT)).toBe(true);
    getFeatureFlag.mockReturnValue(false);
    expect(isFixEnabled(CHECKOUT)).toBe(false);
    getFeatureFlag.mockReturnValue("control");
    expect(isFixEnabled(CHECKOUT)).toBe(false);
    // reading the flag never sends a $feature_flag_called event
    expect(getFeatureFlag).toHaveBeenCalledWith(CHECKOUT, { send_event: false });
  });

  it("is false before PostHog starts, or if reading the flag throws", () => {
    fakePosthog.__loaded = false;
    getFeatureFlag.mockReturnValue(true);
    expect(isFixEnabled(CHECKOUT)).toBe(false);
    fakePosthog.__loaded = true;
    getFeatureFlag.mockImplementation(() => {
      throw new Error("boom");
    });
    expect(isFixEnabled(CHECKOUT)).toBe(false);
  });

  it("is true for keys in ACESO_FIX_FLAGS on a test run, without any PostHog flag", () => {
    getFeatureFlag.mockReturnValue(undefined);
    vi.stubGlobal("window", { __ACESO_SYNTHETIC__: true, __ACESO_FIX_FLAGS__: `${CHECKOUT},aceso-canary-search` });
    expect(isFixEnabled(CHECKOUT)).toBe(true);
    expect(isFixEnabled("aceso-canary-search")).toBe(true);
    expect(isFixEnabled("aceso-canary-other")).toBe(false);
  });

  it("ignores ACESO_FIX_FLAGS outside synthetic (test) traffic", () => {
    getFeatureFlag.mockReturnValue(undefined);
    vi.stubGlobal("window", { __ACESO_FIX_FLAGS__: CHECKOUT });
    expect(isFixEnabled(CHECKOUT)).toBe(false);
  });

  it("is false on the server", () => {
    vi.unstubAllGlobals();
    expect(typeof window).toBe("undefined");
    getFeatureFlag.mockReturnValue(true);
    expect(isFixEnabled(CHECKOUT)).toBe(false);
  });
});
