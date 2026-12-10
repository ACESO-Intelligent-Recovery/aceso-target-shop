/**
 * Shipping rules. Standard delivery is free everywhere (the shop's long-standing
 * promise); express costs extra, more for remote ZIP codes.
 */

export type ShippingMethod = "standard" | "express";
export type ShippingZone = "contiguous" | "remote";

export interface ShippingOption {
  method: ShippingMethod;
  label: string;
  cost: number;
  businessDays: number;
}

export interface ShippingQuote {
  zip: string;
  zone: ShippingZone;
  options: ShippingOption[];
}

export const SHIPPING_METHODS: readonly ShippingMethod[] = ["standard", "express"];

// ZIP prefixes served by air freight only: Alaska (995-999) and Hawaii (967-968),
// plus Puerto Rico (006-009).
const REMOTE_ZIP_PREFIXES = ["995", "996", "997", "998", "999", "967", "968", "006", "007", "008", "009"];

const RATES: Record<ShippingZone, Record<ShippingMethod, { cost: number; businessDays: number }>> = {
  contiguous: {
    standard: { cost: 0, businessDays: 5 },
    express: { cost: 14.99, businessDays: 2 },
  },
  remote: {
    standard: { cost: 0, businessDays: 8 },
    express: { cost: 29.99, businessDays: 3 },
  },
};

const LABELS: Record<ShippingMethod, string> = {
  standard: "Standard delivery",
  express: "Express delivery",
};

export function isValidZip(zip: string): boolean {
  return /^\d{5}$/.test(zip);
}

export function isShippingMethod(value: unknown): value is ShippingMethod {
  return typeof value === "string" && (SHIPPING_METHODS as readonly string[]).includes(value);
}

export function zoneForZip(zip: string): ShippingZone {
  return REMOTE_ZIP_PREFIXES.some((prefix) => zip.startsWith(prefix)) ? "remote" : "contiguous";
}

/** Returns null for a ZIP code that is not five digits. */
export function quoteShipping(zip: string): ShippingQuote | null {
  const trimmed = zip.trim();
  if (!isValidZip(trimmed)) return null;
  const zone = zoneForZip(trimmed);
  return {
    zip: trimmed,
    zone,
    options: SHIPPING_METHODS.map((method) => ({
      method,
      label: LABELS[method],
      ...RATES[zone][method],
    })),
  };
}

export function shippingOption(quote: ShippingQuote, method: ShippingMethod): ShippingOption {
  const option = quote.options.find((candidate) => candidate.method === method);
  if (!option) throw new Error(`No ${method} option in the quote for ${quote.zip}`);
  return option;
}
