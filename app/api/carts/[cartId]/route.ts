import { NextResponse, type NextRequest } from "next/server";
import { addToCart, replaceCart } from "@/lib/server/carts";
import { handleRouteError, readJson } from "@/lib/server/http";
import { getStore } from "@/lib/server/store";

type Context = { params: Promise<{ cartId: string }> };

/** PUT /api/carts/:cartId {items} -> the cart with these lines, priced. */
export async function PUT(request: NextRequest, { params }: Context) {
  try {
    return NextResponse.json(await replaceCart(getStore(), (await params).cartId, await readJson(request)));
  } catch (error) {
    return handleRouteError(error);
  }
}

/** POST /api/carts/:cartId {productId, size?, quantity} -> the cart with the units added. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    return NextResponse.json(await addToCart(getStore(), (await params).cartId, await readJson(request)));
  } catch (error) {
    return handleRouteError(error);
  }
}
