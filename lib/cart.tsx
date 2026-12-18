"use client";

import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { Product, getProductById } from "./products";
import { addCartItem, cartItemKey, normalizeCartItems, productSize, setCartQuantity, type CartItem, type ProductSize } from "./cart-items";

export type { CartItem } from "./cart-items";

/** A cart line; its id and prices arrive with the server's answer. */
export interface CartLine extends CartItem {
  id?: string;
  unitPrice?: number;
  lineTotal?: number;
}

type ServerCart = { lines: Array<Omit<CartLine, "product"> & { id: string; productId: string }>; subtotal: number };
type CartAnswer = { cart: ServerCart; errors: string[] };

async function cartRequest(path: string, method: string, body?: unknown): Promise<CartAnswer> {
  const response = await fetch(`/api/carts/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message ?? "The cart could not be updated.");
  return { cart: data.cart, errors: data.errors ?? [] };
}

function serverLines(cart: ServerCart): CartLine[] {
  return cart.lines.flatMap(({ productId, ...line }) => {
    const product = getProductById(productId);
    return product ? [{ ...line, product }] : [];
  });
}

const requestItems = (items: CartItem[]) =>
  items.map(({ product, quantity, size }) => ({ productId: product.id, quantity, ...(size && { size }) }));

interface CartContextType {
  items: CartLine[];
  /** Adds units; the line shows at once as `preview` until the server answers. */
  addToCart: (product: Product, quantity?: number, size?: ProductSize, preview?: CartItem) => void;
  removeFromCart: (productId: string) => void;
  updateQuantity: (productId: string, quantity: number) => void;
  clearCart: () => void;
  totalCount: number;
  subtotal: number;
  /** Changes the server refused, in its words. */
  errors: string[];
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartLine[]>([]);
  const [serverSubtotal, setServerSubtotal] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const cartId = useRef("");
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);

  /** Sends cart requests one at a time; the last answer's lines replace the ones shown. */
  const send = (path: string, method: string, body?: unknown, changedLine?: string) => {
    setServerSubtotal(null);
    pending.current += 1;
    queue.current = queue.current
      .then(() => cartRequest(`${cartId.current}${path}`, method, body))
      .then((answer) => {
        if (pending.current > 1) return; // a later change is still on its way
        const lines = serverLines(answer.cart);
        setItems((prev) =>
          changedLine ? prev.map((item) => (item.id === changedLine ? lines.find((line) => line.id === changedLine) ?? item : item)) : lines
        );
        setServerSubtotal(answer.cart.subtotal);
        setErrors(answer.errors);
      })
      .catch((error: Error) => setErrors([error.message]))
      .finally(() => (pending.current -= 1));
  };

  useEffect(() => {
    let saved: CartItem[] = [];
    try {
      saved = normalizeCartItems(JSON.parse(localStorage.getItem("aceso_cart") ?? "[]"));
      cartId.current = localStorage.getItem("aceso_cart_id") ?? "";
    } catch {
      // Ignore storage read errors
    }
    cartId.current ||= crypto.randomUUID();
    setItems(saved);
    setIsLoaded(true);
    send("", "PUT", { items: requestItems(saved) });
  }, []);

  useEffect(() => {
    if (isLoaded) {
      try {
        localStorage.setItem("aceso_cart", JSON.stringify(items.map(({ product, quantity, size }) => ({ product, quantity, size }))));
        localStorage.setItem("aceso_cart_id", cartId.current);
      } catch {
        // Ignore storage write errors
      }
    }
  }, [items, isLoaded]);

  const addToCart = (product: Product, quantity = 1, size?: ProductSize, preview: CartItem = { product, quantity, size }) => {
    setItems((prev) => addCartItem(prev, preview.product, preview.quantity, preview.size));
    const selected = productSize(product, size);
    send("", "POST", { productId: product.id, quantity, ...(selected && { size: selected }) });
  };

  const updateQuantity = (key: string, quantity: number) => {
    const line = items.find((item) => cartItemKey(item.product, item.size) === key);
    const next = setCartQuantity(items, key, quantity);
    setItems(next);
    if (!line?.id) send("", "PUT", { items: requestItems(next) });
    else if (quantity <= 0) send(`/lines/${line.id}`, "DELETE");
    else send(`/lines/${line.id}`, "PATCH", { quantity }, line.id);
  };

  const removeFromCart = (key: string) => updateQuantity(key, 0);

  const clearCart = () => {
    cartId.current = crypto.randomUUID();
    setItems([]);
    setServerSubtotal(0);
  };

  const totalCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = serverSubtotal ?? items.reduce((sum, item) => sum + (item.lineTotal ?? item.product.price * item.quantity), 0);

  return (
    <CartContext.Provider value={{ items, addToCart, removeFromCart, updateQuantity, clearCart, totalCount, subtotal, errors }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart(): CartContextType {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error("useCart must be used within a CartProvider");
  }
  return context;
}
