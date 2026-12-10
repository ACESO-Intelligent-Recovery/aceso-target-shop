"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Package } from "lucide-react";
import { orderUnits, type Order } from "@/lib/orders";

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; orders: Order[] };

const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });

/** Order history for the signed-in account. proxy.ts sends signed-out shoppers to /login first. */
export default function OrdersPage() {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/orders", { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) {
          setState({ status: "error", message: data?.error?.message ?? "Could not load your orders." });
          return;
        }
        setState({ status: "ready", orders: data.orders as Order[] });
      })
      .catch((error: unknown) => {
        if ((error as Error).name === "AbortError") return;
        setState({ status: "error", message: "Could not load your orders." });
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-500 hover:text-neutral-800">
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Return to Shop</span>
      </Link>

      <div className="pb-4 border-b border-neutral-200">
        <h1 className="text-2xl font-bold text-neutral-900">Your Orders</h1>
        <p className="text-xs text-neutral-500 mt-0.5">Orders placed while signed in to this account.</p>
      </div>

      {state.status === "loading" && <p className="text-sm text-neutral-500">Loading your orders...</p>}
      {state.status === "error" && (
        <p role="alert" className="text-sm text-red-600">
          {state.message}
        </p>
      )}
      {state.status === "ready" && state.orders.length === 0 && (
        <div className="text-center py-12 space-y-3">
          <Package className="w-8 h-8 text-neutral-400 mx-auto" />
          <p className="text-sm text-neutral-500">You have not placed any orders yet.</p>
          <Link href="/search" className="text-xs font-semibold text-emerald-600 hover:text-emerald-700">
            Start Shopping
          </Link>
        </div>
      )}
      {state.status === "ready" && state.orders.length > 0 && (
        <ul className="space-y-4">
          {state.orders.map((order) => (
            <li
              key={order.id}
              data-testid="order-row"
              className="bg-white p-5 rounded-2xl border border-neutral-200 shadow-2xs space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-neutral-900">{order.id}</span>
                <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-semibold capitalize">
                  {order.status}
                </span>
              </div>
              <ul className="text-neutral-600 space-y-1">
                {order.lines.map((line) => (
                  <li key={`${line.productId}:${line.size ?? ""}`} className="flex justify-between">
                    <span>
                      {line.name}
                      {line.size && ` (${line.size})`} × {line.quantity}
                    </span>
                    <span>${line.lineTotal.toFixed(2)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-neutral-100 text-neutral-500">
                <span>
                  {DATE_FORMAT.format(new Date(order.createdAt))} · {orderUnits(order)} items ·{" "}
                  {order.shipping.method === "express" ? "Express" : "Standard"} delivery
                  {order.promoCode && ` · ${order.promoCode}`}
                </span>
                <span className="font-bold text-neutral-900">Total ${order.amounts.total.toFixed(2)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
