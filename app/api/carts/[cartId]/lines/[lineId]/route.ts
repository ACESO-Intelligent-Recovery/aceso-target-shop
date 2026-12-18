import { NextResponse, type NextRequest } from "next/server";
import { removeLine, setLineQuantity } from "@/lib/server/carts";
import { handleRouteError, readJson } from "@/lib/server/http";
import { getStore } from "@/lib/server/store";

type Context = { params: Promise<{ cartId: string; lineId: string }> };

/** PATCH /api/carts/:cartId/lines/:lineId {quantity} -> the cart after the change. */
export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const { cartId, lineId } = await params;
    return NextResponse.json(await setLineQuantity(getStore(), cartId, lineId, await readJson(request)));
  } catch (error) {
    return handleRouteError(error);
  }
}

/** DELETE /api/carts/:cartId/lines/:lineId -> the cart without that line. */
export async function DELETE(_request: NextRequest, { params }: Context) {
  try {
    const { cartId, lineId } = await params;
    return NextResponse.json(await removeLine(getStore(), cartId, lineId));
  } catch (error) {
    return handleRouteError(error);
  }
}
