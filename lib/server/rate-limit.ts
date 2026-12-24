/**
 * A small in-memory rate limit for order placement. It is per server instance
 * (like the memory store), so it bounds a single client's burst rather than
 * giving an exact global count.
 */

import { OrderError } from "./order-service";

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    /** Keys kept at most; the least recently used is dropped first. */
    readonly maxKeys = 10_000
  ) {}

  /** Records one hit for key and says whether it is within the limit. A refused hit is not recorded. */
  take(key: string, now: number = Date.now()): boolean {
    const since = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((time) => time > since);
    this.hits.delete(key);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    while (this.hits.size > this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
    return true;
  }
}

/** Orders per session per minute. A shopper places one order at a time. */
export const DEFAULT_ORDERS_PER_SESSION_PER_MINUTE = 20;
/**
 * Orders per client address per minute. Kept high: the synthetic traffic places
 * all its orders from one address (12 runs of every journey per 5 minutes).
 */
export const DEFAULT_ORDERS_PER_IP_PER_MINUTE = 300;
const MINUTE_MS = 60_000;

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export interface OrderRateLimits {
  perSession: RateLimiter;
  perIp: RateLimiter;
}

export function createOrderRateLimits(env: Record<string, string | undefined> = process.env): OrderRateLimits {
  return {
    perSession: new RateLimiter(
      positiveInteger(env.LAB_ORDER_LIMIT_PER_SESSION, DEFAULT_ORDERS_PER_SESSION_PER_MINUTE),
      MINUTE_MS
    ),
    perIp: new RateLimiter(positiveInteger(env.LAB_ORDER_LIMIT_PER_IP, DEFAULT_ORDERS_PER_IP_PER_MINUTE), MINUTE_MS),
  };
}

// One set of limits per server process, kept on globalThis like the store.
const globalLimits = globalThis as typeof globalThis & { __labShopOrderLimits?: OrderRateLimits };

export function getOrderRateLimits(): OrderRateLimits {
  globalLimits.__labShopOrderLimits ??= createOrderRateLimits();
  return globalLimits.__labShopOrderLimits;
}

/** Throws OrderError(429) when this session or client address has placed too many orders lately. */
export function checkOrderRateLimit(
  client: { sessionId: string; ip?: string },
  limits: OrderRateLimits = getOrderRateLimits(),
  now: number = Date.now()
): void {
  const tooMany = () =>
    new OrderError(429, "rate_limited", "Too many orders in a short time. Please wait a minute and try again.");
  if (!limits.perSession.take(`sid:${client.sessionId}`, now)) throw tooMany();
  if (client.ip && !limits.perIp.take(`ip:${client.ip}`, now)) throw tooMany();
}
