"use client";

import { useEffect, useState } from "react";
import type { CartItem } from "@/lib/cart-items";
import { productSize } from "@/lib/cart-items";
import type { Order, PlaceOrderRequest } from "@/lib/orders";
import { priceOrder } from "@/lib/pricing";
import { isValidZip, shippingOption, type ShippingMethod, type ShippingQuote } from "@/lib/shipping";

export interface AppliedPromo {
  code: string;
  description: string;
  discount: number;
  freeExpress: boolean;
}

interface QuoteResult {
  zip: string;
  quote: ShippingQuote | null;
  error?: string;
}

export interface PlacedOrder {
  orderId: string;
  total: number;
  /** Extra checkout_completed properties: delivery method and any promo. */
  details: { shippingMethod: ShippingMethod; promoCode?: string; discount?: number };
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data = await response.json();
    return data?.error?.message ?? data?.message ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Delivery options, promo code and order placement for the checkout page.
 * The server prices the order again when it is placed, so the amounts shown
 * here are a preview of what the order API will charge.
 */
export function useCheckoutOrder({
  items,
  subtotal,
  email,
  zip: rawZip,
}: {
  items: CartItem[];
  subtotal: number;
  email: string;
  zip: string;
}) {
  const zip = rawZip.trim();
  const zipIsValid = isValidZip(zip);

  const [shippingMethod, setShippingMethod] = useState<ShippingMethod>("standard");
  const [quoteResult, setQuoteResult] = useState<QuoteResult | null>(null);
  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState<AppliedPromo | null>(null);
  const [promoMessage, setPromoMessage] = useState<string | null>(null);
  const [isCheckingPromo, setIsCheckingPromo] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);

  // Ask the server for delivery options whenever the ZIP code becomes a valid one.
  useEffect(() => {
    if (!zipIsValid) return;
    const controller = new AbortController();
    fetch(`/api/shipping/quote?zip=${encodeURIComponent(zip)}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          setQuoteResult({ zip, quote: null, error: await errorMessage(response, "Delivery is not available to this ZIP code.") });
          return;
        }
        setQuoteResult({ zip, quote: (await response.json()) as ShippingQuote });
      })
      .catch((error: unknown) => {
        if ((error as Error).name === "AbortError") return;
        setQuoteResult({ zip, quote: null, error: "Could not load delivery options. Please try again." });
      });
    return () => controller.abort();
  }, [zip, zipIsValid]);

  // A quote for an older ZIP code is never shown.
  const currentQuote = zipIsValid && quoteResult?.zip === zip ? quoteResult : null;
  const quote = currentQuote?.quote ?? null;
  const selectedShipping = quote ? shippingOption(quote, shippingMethod) : null;
  const expressIsFree = Boolean(appliedPromo?.freeExpress) && shippingMethod === "express";
  const shippingCost = selectedShipping && !expressIsFree ? selectedShipping.cost : 0;

  const price = priceOrder({
    subtotal,
    discount: appliedPromo?.discount ?? 0,
    shipping: shippingCost,
  });

  const orderItems: PlaceOrderRequest["items"] = items.map((it) => ({
    productId: it.product.id,
    quantity: it.quantity,
    ...(productSize(it.product, it.size) && { size: productSize(it.product, it.size) }),
  }));

  const applyPromo = async () => {
    const code = promoInput.trim();
    if (!code || isCheckingPromo) return;
    setIsCheckingPromo(true);
    setPromoMessage(null);
    try {
      const response = await fetch("/api/promo/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, subtotal, email, items: orderItems }),
      });
      if (!response.ok) {
        setAppliedPromo(null);
        setPromoMessage(await errorMessage(response, "That promo code cannot be used."));
        return;
      }
      const result = await response.json();
      if (result.valid) {
        setAppliedPromo({
          code: result.code,
          description: result.description,
          discount: result.discount,
          freeExpress: result.freeExpress,
        });
        setPromoInput("");
      } else {
        setAppliedPromo(null);
        setPromoMessage(result.message);
      }
    } catch {
      setPromoMessage("Could not check the code. Please try again.");
    } finally {
      setIsCheckingPromo(false);
    }
  };

  /** Places the order. Returns null (and sets orderError) when it fails. */
  const submitOrder = async (): Promise<PlacedOrder | null> => {
    setOrderError(null);
    const request: PlaceOrderRequest = {
      items: orderItems,
      email,
      zip,
      shippingMethod,
      ...(appliedPromo && { promoCode: appliedPromo.code }),
    };
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        setOrderError(await errorMessage(response, "Your order could not be placed. Please try again."));
        return null;
      }
      const { order } = (await response.json()) as { order: Order };
      return {
        orderId: order.id,
        total: order.amounts.total,
        details: {
          shippingMethod: order.shipping.method,
          ...(order.promoCode && { promoCode: order.promoCode, discount: order.amounts.discount }),
        },
      };
    } catch {
      setOrderError("Could not reach the shop. Please try again.");
      return null;
    }
  };

  return {
    price,
    orderError,
    submitOrder,
    delivery: {
      zipIsValid,
      isLoading: zipIsValid && !currentQuote,
      error: currentQuote?.error,
      quote,
      shippingMethod,
      setShippingMethod,
      shippingCost,
      freeExpress: Boolean(appliedPromo?.freeExpress),
    },
    promo: {
      input: promoInput,
      setInput: setPromoInput,
      applied: appliedPromo,
      message: promoMessage,
      isChecking: isCheckingPromo,
      apply: applyPromo,
      remove: () => setAppliedPromo(null),
    },
  };
}

export type CheckoutDelivery = ReturnType<typeof useCheckoutOrder>["delivery"];
export type CheckoutPromo = ReturnType<typeof useCheckoutOrder>["promo"];
