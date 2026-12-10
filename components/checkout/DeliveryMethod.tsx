"use client";

import { Truck } from "lucide-react";
import type { CheckoutDelivery } from "@/hooks/useCheckoutOrder";

export default function DeliveryMethod({ delivery }: { delivery: CheckoutDelivery }) {
  const { zipIsValid, isLoading, error, quote, shippingMethod, setShippingMethod, freeExpress } = delivery;

  return (
    <fieldset className="bg-white p-6 rounded-2xl border border-neutral-200 shadow-2xs space-y-4">
      <legend className="sr-only">Delivery method</legend>
      <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
        <Truck className="w-4 h-4 text-emerald-600" />
        <span>Delivery Method</span>
      </h2>
      {!zipIsValid && <p className="text-xs text-neutral-500">Enter a 5-digit ZIP code to see delivery options.</p>}
      {isLoading && <p className="text-xs text-neutral-500">Loading delivery options...</p>}
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      {quote && (
        <div className="space-y-2 text-xs">
          {quote.options.map((option) => {
            const optionIsFree = option.cost === 0 || (option.method === "express" && freeExpress);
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
  );
}
