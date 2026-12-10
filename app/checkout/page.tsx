"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ShieldCheck, CreditCard, Lock, ArrowLeft, CheckCircle2, Truck, Tag } from "lucide-react";
import { useCart } from "@/lib/cart";
import { cartItemKey, productSize } from "@/lib/cart-items";
import type { Order, PlaceOrderRequest } from "@/lib/orders";
import { priceOrder } from "@/lib/pricing";
import { isValidZip, shippingOption, type ShippingMethod, type ShippingQuote } from "@/lib/shipping";
import { trackEvent } from "@/lib/telemetry";

interface AppliedPromo {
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

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data = await response.json();
    return data?.error?.message ?? data?.message ?? fallback;
  } catch {
    return fallback;
  }
}

export default function CheckoutPage() {
  const router = useRouter();
  const { items, subtotal, clearCart } = useCart();

  const [formData, setFormData] = useState({
    fullName: "Synthetic User",
    email: "synthetic-01@test.aceso.dev",
    address: "100 Innovation Way",
    city: "San Francisco",
    state: "CA",
    zip: "94107",
    cardNumber: "4242 •••• •••• 4242",
    expDate: "12/28",
    cvv: "123",
  });

  const [isProcessing, setIsProcessing] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [shippingMethod, setShippingMethod] = useState<ShippingMethod>("standard");
  const [quoteResult, setQuoteResult] = useState<QuoteResult | null>(null);
  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState<AppliedPromo | null>(null);
  const [promoMessage, setPromoMessage] = useState<string | null>(null);
  const [isCheckingPromo, setIsCheckingPromo] = useState(false);

  const zip = formData.zip.trim();
  const zipIsValid = isValidZip(zip);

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
  const quoteReady = selectedShipping !== null;
  const expressIsFree = Boolean(appliedPromo?.freeExpress) && shippingMethod === "express";
  const shippingCost = selectedShipping && !expressIsFree ? selectedShipping.cost : 0;

  const { discount, tax, total } = priceOrder({
    subtotal,
    discount: appliedPromo?.discount ?? 0,
    shipping: shippingCost,
  });

  useEffect(() => {
    // The order is priced once the delivery cost is known.
    if (!quoteReady) return;
    if (items.length > 0) {
      // Track checkout_started funnel event for PostHog
      trackEvent("checkout_started", {
        itemsCount: items.length,
        subtotal,
        total,
      });
    }
  }, [items.length, subtotal, total, quoteReady]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const applyPromo = async () => {
    const code = promoInput.trim();
    if (!code || isCheckingPromo) return;
    setIsCheckingPromo(true);
    setPromoMessage(null);
    try {
      const response = await fetch("/api/promo/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, subtotal, email: formData.email }),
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

  const handleCompleteOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quoteReady) return;
    setIsProcessing(true);
    setOrderError(null);

    const request: PlaceOrderRequest = {
      items: items.map((it) => ({
        productId: it.product.id,
        quantity: it.quantity,
        ...(productSize(it.product, it.size) && { size: productSize(it.product, it.size) }),
      })),
      email: formData.email,
      zip,
      shippingMethod,
      ...(appliedPromo && { promoCode: appliedPromo.code }),
    };

    let order: Order;
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        setOrderError(await errorMessage(response, "Your order could not be placed. Please try again."));
        setIsProcessing(false);
        return;
      }
      order = ((await response.json()) as { order: Order }).order;
    } catch {
      setOrderError("Could not reach the shop. Please try again.");
      setIsProcessing(false);
      return;
    }

    // Track checkout_completed funnel event for PostHog (HC-1.1 verification)
    trackEvent("checkout_completed", {
      orderId: order.id,
      total: order.amounts.total,
      itemsCount: items.reduce((acc, it) => acc + it.quantity, 0),
      items: items.map((it) => ({
        id: it.product.id,
        name: it.product.name,
        price: it.product.price,
        quantity: it.quantity,
      })),
      shippingMethod: order.shipping.method,
      ...(order.promoCode && { promoCode: order.promoCode, discount: order.amounts.discount }),
    });

    clearCart();
    setIsProcessing(false);
    router.push(`/order-success?orderId=${order.id}&total=${order.amounts.total.toFixed(2)}`);
  };

  if (items.length === 0) {
    return (
      <div className="max-w-md mx-auto px-4 py-20 text-center space-y-4">
        <h1 className="text-xl font-bold text-neutral-900">Your cart is empty</h1>
        <p className="text-xs text-neutral-500">Add at least one product to checkout.</p>
        <Link
          href="/search"
          className="inline-block px-4 py-2 bg-emerald-600 text-white rounded-lg text-xs font-semibold hover:bg-emerald-500"
        >
          Return to Shop
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <Link href="/cart" className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-500 hover:text-neutral-800">
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Return to Cart</span>
      </Link>

      <div className="flex items-center justify-between pb-4 border-b border-neutral-200">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">Checkout</h1>
          <p className="text-xs text-neutral-500 mt-0.5">Complete your synthetic payment and verify event delivery.</p>
        </div>
        <div className="flex items-center gap-1 text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full font-medium">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <span>Telemetry Armed</span>
        </div>
      </div>

      <form onSubmit={handleCompleteOrder} className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Column: Shipping & Payment */}
        <div className="lg:col-span-2 space-y-6">
          {/* Shipping Address */}
          <div className="bg-white p-6 rounded-2xl border border-neutral-200 shadow-2xs space-y-4">
            <h2 className="text-base font-bold text-neutral-900">1. Shipping Information</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block text-neutral-700 font-semibold mb-1">Full Name</label>
                <input
                  type="text"
                  name="fullName"
                  required
                  value={formData.fullName}
                  onChange={handleChange}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-neutral-700 font-semibold mb-1">Email Address</label>
                <input
                  type="email"
                  name="email"
                  required
                  value={formData.email}
                  onChange={handleChange}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-neutral-700 font-semibold mb-1">Street Address</label>
                <input
                  type="text"
                  name="address"
                  required
                  value={formData.address}
                  onChange={handleChange}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-neutral-700 font-semibold mb-1">City</label>
                <input
                  type="text"
                  name="city"
                  required
                  value={formData.city}
                  onChange={handleChange}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-neutral-700 font-semibold mb-1">ZIP Code</label>
                <input
                  type="text"
                  name="zip"
                  required
                  value={formData.zip}
                  onChange={handleChange}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Delivery Method */}
          <fieldset className="bg-white p-6 rounded-2xl border border-neutral-200 shadow-2xs space-y-4">
            <legend className="sr-only">Delivery method</legend>
            <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
              <Truck className="w-4 h-4 text-emerald-600" />
              <span>Delivery Method</span>
            </h2>
            {!zipIsValid && <p className="text-xs text-neutral-500">Enter a 5-digit ZIP code to see delivery options.</p>}
            {zipIsValid && !currentQuote && <p className="text-xs text-neutral-500">Loading delivery options...</p>}
            {currentQuote?.error && <p role="alert" className="text-xs text-red-600">{currentQuote.error}</p>}
            {quote && (
              <div className="space-y-2 text-xs">
                {quote.options.map((option) => {
                  const optionIsFree = option.cost === 0 || (option.method === "express" && appliedPromo?.freeExpress);
                  return (
                    <label
                      key={option.method}
                      className={`flex items-center justify-between gap-3 p-3 rounded-xl border cursor-pointer ${
                        shippingMethod === option.method ? "border-emerald-500 bg-emerald-50/40" : "border-neutral-200"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="shippingMethod"
                          value={option.method}
                          checked={shippingMethod === option.method}
                          onChange={() => setShippingMethod(option.method)}
                          className="accent-emerald-600"
                        />
                        <span>
                          <span className="font-semibold text-neutral-900 block">{option.label}</span>
                          <span className="text-neutral-500">{option.businessDays} business days</span>
                        </span>
                      </span>
                      <span className="font-semibold text-neutral-900">
                        {optionIsFree ? "Free" : `+$${option.cost.toFixed(2)}`}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </fieldset>

          {/* Payment Method */}
          <div className="bg-white p-6 rounded-2xl border border-neutral-200 shadow-2xs space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-neutral-900">2. Synthetic Payment</h2>
              <div className="flex items-center gap-1 text-xs text-neutral-400">
                <Lock className="w-3.5 h-3.5" />
                <span>Simulated Sandbox</span>
              </div>
            </div>

            <div className="border border-emerald-500/50 bg-emerald-50/40 p-4 rounded-xl flex items-start gap-3">
              <CreditCard className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
              <div className="text-xs">
                <p className="font-semibold text-emerald-950">Synthetic Test Card Active</p>
                <p className="text-emerald-700 mt-0.5">
                  Transactions in this reference shop are simulated. No actual financial processing takes place.
                </p>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-neutral-700 font-semibold mb-1">Card Number</label>
                <input
                  type="text"
                  name="cardNumber"
                  required
                  value={formData.cardNumber}
                  onChange={handleChange}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-neutral-700 font-semibold mb-1">Expiration</label>
                  <input
                    type="text"
                    name="expDate"
                    required
                    value={formData.expDate}
                    onChange={handleChange}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-neutral-700 font-semibold mb-1">Security Code (CVV)</label>
                  <input
                    type="text"
                    name="cvv"
                    required
                    value={formData.cvv}
                    onChange={handleChange}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Order Review & Button */}
        <div className="space-y-6">
          <div className="bg-white p-6 rounded-2xl border border-neutral-200 shadow-2xs space-y-5">
            <h2 className="text-base font-bold text-neutral-900">Order Summary</h2>

            <div className="divide-y divide-neutral-100 max-h-60 overflow-y-auto pr-1">
              {items.map(({ product, quantity, size }) => (
                <div key={cartItemKey(product, size)} className="py-2.5 flex justify-between items-center text-xs">
                  <div className="truncate pr-2">
                    <span className="font-semibold text-neutral-800">{product.name}</span>
                    <span className="text-neutral-400 block">Qty: {quantity}</span>
                    {productSize(product, size) && <span className="text-neutral-500 block">Size: {productSize(product, size)}</span>}
                  </div>
                  <span className="font-semibold text-neutral-900 flex-shrink-0">
                    ${(product.price * quantity).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>

            <div className="border-t border-neutral-200 pt-3 space-y-2 text-xs">
              <label htmlFor="promoCode" className="flex items-center gap-1.5 font-semibold text-neutral-700">
                <Tag className="w-3.5 h-3.5 text-emerald-600" />
                <span>Promo code</span>
              </label>
              <div className="flex gap-2">
                <input
                  id="promoCode"
                  type="text"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter applies the code; it must not place the order.
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void applyPromo();
                    }
                  }}
                  placeholder="e.g. WELCOME10"
                  className="flex-1 min-w-0 px-3 py-2 border border-neutral-300 rounded-lg uppercase focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void applyPromo()}
                  disabled={isCheckingPromo || promoInput.trim() === ""}
                  className="px-3 py-2 rounded-lg bg-neutral-900 text-white font-semibold disabled:bg-neutral-300"
                >
                  {isCheckingPromo ? "Checking..." : "Apply"}
                </button>
              </div>
              {promoMessage && <p role="alert" className="text-red-600">{promoMessage}</p>}
              {appliedPromo && (
                <div className="flex items-center justify-between text-emerald-700">
                  <span>
                    {appliedPromo.code} applied: {appliedPromo.description}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAppliedPromo(null)}
                    className="text-neutral-500 hover:text-red-600 underline"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>

            <div className="border-t border-neutral-200 pt-3 space-y-2 text-xs">
              <div className="flex justify-between text-neutral-600">
                <span>Subtotal</span>
                <span>${subtotal.toFixed(2)}</span>
              </div>
              {appliedPromo && discount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount ({appliedPromo.code})</span>
                  <span>-${discount.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-neutral-600">
                <span>Shipping</span>
                {!quoteReady ? (
                  <span className="text-neutral-400">—</span>
                ) : shippingCost === 0 ? (
                  <span className="text-emerald-600 font-semibold">Free</span>
                ) : (
                  <span>${shippingCost.toFixed(2)}</span>
                )}
              </div>
              <div className="flex justify-between text-neutral-600">
                <span>Tax (8%)</span>
                <span>${tax.toFixed(2)}</span>
              </div>
              <div className="border-t border-neutral-200 pt-3 flex justify-between text-sm font-black text-neutral-900">
                <span>Total</span>
                <span>${total.toFixed(2)}</span>
              </div>
            </div>

            {orderError && (
              <p role="alert" className="text-xs text-red-600">
                {orderError}
              </p>
            )}

            <button
              type="submit"
              disabled={isProcessing || !quoteReady}
              className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:bg-neutral-400 text-white font-bold py-3.5 px-4 rounded-xl transition shadow-sm text-sm"
            >
              {isProcessing ? (
                <span>Authorizing Order...</span>
              ) : !quoteReady ? (
                <span>Calculating delivery...</span>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Place Order (${total.toFixed(2)})</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
