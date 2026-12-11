"use client";

import { Tag } from "lucide-react";
import type { CheckoutPromo } from "@/hooks/useCheckoutOrder";

export default function PromoCodeField({ promo }: { promo: CheckoutPromo }) {
  const { input, setInput, applied, message, isChecking, apply, remove } = promo;

  return (
    <div className="border-t border-neutral-200 pt-3 space-y-2 text-xs">
      <label htmlFor="promoCode" className="flex items-center gap-1.5 font-semibold text-neutral-700">
        <Tag className="w-3.5 h-3.5 text-emerald-600" />
        <span>Promo code</span>
      </label>
      <div className="flex gap-2">
        <input
          id="promoCode"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            // Enter applies the code; it must not place the order.
            if (e.key === "Enter") {
              e.preventDefault();
              void apply();
            }
          }}
          placeholder="e.g. WELCOME10"
          className="flex-1 min-w-0 px-3 py-2 border border-neutral-300 rounded-lg uppercase focus:ring-2 focus:ring-emerald-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => void apply()}
          disabled={isChecking || input.trim() === ""}
          className="px-3 py-2 rounded-lg bg-neutral-900 text-white font-semibold disabled:bg-neutral-300"
        >
          {isChecking ? "Checking..." : "Apply"}
        </button>
      </div>
      {message && <p role="alert" className="text-red-600">{message}</p>}
      {applied && (
        <div className="flex items-center justify-between text-emerald-700">
          <span>
            {applied.code} applied: {applied.description}
          </span>
          <button type="button" onClick={remove} className="text-neutral-500 hover:text-red-600 underline">
            Remove
          </button>
        </div>
      )}
    </div>
  );
}
