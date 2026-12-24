import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { DEV_ONLY_SESSION_SECRET, isHostedDeployment, sessionSecret } from "@/lib/server/session-secret";

const SECRET = "a-long-enough-test-value";

afterEach(() => vi.unstubAllEnvs());

describe("sessionSecret on a hosted deployment", () => {
  it("returns the configured value", () => {
    expect(sessionSecret({ VERCEL: "1", LAB_SESSION_SECRET: ` ${SECRET} ` })).toBe(SECRET);
  });

  it.each([
    ["not set", undefined, "is not set"],
    ["blank", "   ", "is not set"],
    ["too short", "tooshort-value1", "is too short"],
    ["the development default", DEV_ONLY_SESSION_SECRET, "is the development default"],
  ])("refuses to run when the value is %s, without printing it", (_name, value, problem) => {
    let message = "";
    try {
      sessionSecret({ VERCEL: "1", LAB_SESSION_SECRET: value });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(`LAB_SESSION_SECRET ${problem}`);
    if (value?.trim()) expect(message).not.toContain(value);
  });

  it("stops requests, not only the build", () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("LAB_SESSION_SECRET", "");
    expect(() => proxy(new NextRequest("https://shop.example/"))).toThrow(/LAB_SESSION_SECRET is not set/);
  });
});

describe("sessionSecret elsewhere", () => {
  it("falls back to the development default, also in a local production build", () => {
    for (const env of [{}, { NODE_ENV: "production" }, { VERCEL_ENV: "preview" }, { VERCEL: "0" }]) {
      expect(isHostedDeployment(env)).toBe(false);
      expect(sessionSecret(env)).toBe(DEV_ONLY_SESSION_SECRET);
    }
  });
});
